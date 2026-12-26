import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import Fastify from 'fastify';
import { PGlite } from '@electric-sql/pglite';
import type { Pool } from 'pg';
import {
  autoReplyChannelConfigSchema,
  autoReplyChannels,
  autoReplyDryRunSchema,
  autoReplyScheduleState,
  defaultAutoReplyChannelConfig,
  defaultAutoReplyConfig,
  type AutoReplyChannel,
  type AutoReplyKnowledge,
} from '../src/shared/auto-reply.ts';
import type {
  AutoReplyAdapter,
  AutoReplyInbound,
  AutoReplyGenerator,
} from '../src/ports/auto-reply.ts';
import type { IntegrationProvider, IntegrationSession } from '../src/ports/integrations.ts';
import { createGmailAutoReplyAdapter } from '../src/providers/auto-reply/gmail.ts';
import { createMetaAutoReplyAdapter } from '../src/providers/auto-reply/meta.ts';
import { createTelegramAutoReplyAdapter } from '../src/providers/auto-reply/telegram.ts';
import { gmailExecute } from '../src/providers/local/gmail.ts';
import { createAutoReply, createAutoReplyGenerator } from '../src/server/auto-reply.ts';

async function memoryDatabase() {
  const db = new PGlite();
  const pool = {
    query: async (text: string, params: unknown[] = []) => {
      const result = await db.query(text, params as never[]);
      const rows = result.rows as unknown[];
      const isSelect = /^\s*select/i.test(text);
      return { rows, rowCount: isSelect ? rows.length : (result.affectedRows ?? rows.length) };
    },
  } as unknown as Pool;
  return { pool, close: () => db.close() };
}

type FakeChannel = {
  adapter: AutoReplyAdapter;
  sent: Array<{ message: AutoReplyInbound; text: string }>;
};

function fakeChannel(channel: AutoReplyChannel, selfIds: string[] = []): FakeChannel {
  const sent: Array<{ message: AutoReplyInbound; text: string }> = [];
  return {
    sent,
    adapter: {
      channel,
      status: async () => ({
        state: 'connected',
        detail: `${channel} is connected on this computer.`,
        selfIds,
      }),
      send: async (message, reply) => {
        sent.push({ message, text: reply.text });
        return { id: `${channel}-sent-${sent.length}` };
      },
    },
  };
}

const sampleKnowledge: AutoReplyKnowledge = {
  title: 'Opening hours',
  snippet: 'We open Monday to Friday, 09:00 to 17:00.',
};

async function engineFor(
  t: TestContext,
  overrides?: {
    generator?: AutoReplyGenerator;
    extraAdapters?: AutoReplyAdapter[];
    channelOverrides?: Partial<Record<AutoReplyChannel, AutoReplyAdapter>>;
  },
) {
  const database = await memoryDatabase();
  t.after(() => database.close());
  const channels = Object.fromEntries(
    autoReplyChannels.map((channel) => [
      channel,
      fakeChannel(channel, channel === 'gmail' ? ['owner@example.test'] : []),
    ]),
  ) as Record<AutoReplyChannel, FakeChannel>;
  const adapters = autoReplyChannels.map(
    (channel) => overrides?.channelOverrides?.[channel] ?? channels[channel].adapter,
  );
  const knowledgeQueries: string[] = [];
  const generated: Array<{ text: string; knowledge: AutoReplyKnowledge[] }> = [];
  const generator =
    overrides?.generator ??
    ({
      generate: async (input) => {
        generated.push({ text: input.message.text, knowledge: input.knowledge });
        return `Reply to: ${input.message.text} | ${input.knowledge.map((item) => item.snippet).join(' ')}`;
      },
    } satisfies AutoReplyGenerator);
  const engine = createAutoReply({
    pool: database.pool,
    ownerId: 'owner-auto-reply',
    adapters: [...adapters, ...(overrides?.extraAdapters ?? [])],
    knowledge: {
      search: async (query) => {
        knowledgeQueries.push(query);
        return { results: [sampleKnowledge] };
      },
    },
    generator,
    pollIntervalMs: 60_000,
  });
  return { engine, channels, knowledgeQueries, generated };
}

function gmailInbound(change: Partial<AutoReplyInbound> = {}): AutoReplyInbound {
  return {
    channel: 'gmail',
    provider: 'gmail',
    messageId: 'msg-1',
    threadId: 'thread-1',
    senderId: 'customer@example.test',
    senderName: 'Customer',
    subject: 'Question',
    text: 'When are you open?',
    receivedAt: new Date().toISOString(),
    ...change,
  };
}

function utcClock(date: Date) {
  return `${String(date.getUTCHours()).padStart(2, '0')}:${String(date.getUTCMinutes()).padStart(2, '0')}`;
}

test('auto-reply defaults to Draft Only and waits for approval before sending', async (t) => {
  const { engine, channels } = await engineFor(t);
  const initial = await engine.overview();
  assert.equal(initial.cloud, 'upcoming');
  assert.equal(initial.localOnly, true);
  assert.equal(initial.config.paused, false);
  for (const channel of autoReplyChannels) {
    assert.equal(initial.config.channels[channel].mode, 'draft');
    assert.equal(initial.config.channels[channel].knowledgeEnabled, true);
    assert.equal(initial.config.channels[channel].includePromotions, false);
    assert.equal(initial.config.channels[channel].allowGroups, false);
  }
  await engine.updateChannel('gmail', { mode: 'off', cooldownSeconds: 0 });
  assert.equal(await engine.ingest(gmailInbound()), 'ignored');
  assert.equal(channels.gmail.sent.length, 0);
  let activity = (await engine.overview()).activity;
  assert.equal(activity.length, 1);
  assert.equal(activity[0]?.status, 'ignored');
  assert.equal(activity[0]?.reason, 'channel_off');

  await engine.updateChannel('gmail', { mode: 'draft', cooldownSeconds: 0 });
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'msg-2', threadId: 'thread-2' })),
    'drafted',
  );
  assert.equal(channels.gmail.sent.length, 0);
  activity = (await engine.overview()).activity;
  const draft = activity.find((entry) => entry.status === 'drafted');
  assert.ok(draft);
  assert.equal(
    draft.reply,
    'Reply to: When are you open? | We open Monday to Friday, 09:00 to 17:00.',
  );
  assert.deepEqual(draft.knowledge, [sampleKnowledge]);
  assert.equal((await engine.overview()).counts.drafts, 1);

  await engine.approve(draft.id);
  assert.equal(channels.gmail.sent.length, 1);
  assert.equal(channels.gmail.sent[0]?.text, draft.reply);
  const sent = (await engine.overview()).activity.find((entry) => entry.id === draft.id);
  assert.equal(sent?.status, 'sent');
  assert.equal(sent?.providerId, 'gmail-sent-1');
  await assert.rejects(() => engine.approve(draft.id), /Only a saved draft/);

  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'msg-3', threadId: 'thread-3' })),
    'drafted',
  );
  const second = (await engine.overview()).activity.find(
    (entry) => entry.status === 'drafted' && entry.id !== draft.id,
  );
  assert.ok(second);
  await engine.discard(second.id);
  assert.equal(
    (await engine.overview()).activity.find((entry) => entry.id === second.id)?.status,
    'discarded',
  );
  await assert.rejects(() => engine.discard(second.id), /Only a saved draft/);
});

test('auto-send blocks loops, automated senders, lists, keywords, cooldown and rate limits', async (t) => {
  const { engine, channels, knowledgeQueries } = await engineFor(t);
  await engine.updateChannel('gmail', {
    mode: 'auto_send',
    cooldownSeconds: 60,
    maxRepliesPerHour: 20,
    duplicateWindowMinutes: 10,
  });
  assert.equal(await engine.ingest(gmailInbound({ messageId: 'ok-1', threadId: 't-ok' })), 'sent');
  assert.equal(channels.gmail.sent.length, 1);
  assert.equal(knowledgeQueries[0], 'When are you open?');
  const countAfterFirst = (await engine.overview()).activity.length;

  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'ok-1', threadId: 't-ok' })),
    'duplicate',
  );
  assert.equal((await engine.overview()).activity.length, countAfterFirst);

  assert.equal(
    await engine.ingest(
      gmailInbound({ messageId: 'self-1', threadId: 't-self', senderId: 'owner@example.test' }),
    ),
    'ignored',
  );
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'echo-1', threadId: 't-echo', isEcho: true })),
    'ignored',
  );
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'auto-1',
        threadId: 't-auto',
        senderId: 'no-reply@service.example.test',
      }),
    ),
    'ignored',
  );
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'daemon-1',
        threadId: 't-daemon',
        senderId: 'MAILER-DAEMON@example.test',
      }),
    ),
    'ignored',
  );
  let activity = (await engine.overview()).activity;
  assert.equal(
    activity.find((entry) => entry.sender === 'owner@example.test')?.reason,
    'self_message',
  );
  const reasons = activity.map((entry) => entry.reason);
  assert.ok(reasons.includes('self_message'));
  assert.ok(reasons.includes('automated_sender'));

  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'cool-1',
        threadId: 't-cool',
        senderId: 'customer@example.test',
      }),
    ),
    'blocked',
  );
  activity = (await engine.overview()).activity;
  const cooldown = activity.find(
    (entry) => entry.status === 'blocked' && entry.reason === 'cooldown',
  );
  assert.ok(cooldown);
  assert.equal(channels.gmail.sent.length, 1);

  await engine.updateChannel('gmail', { cooldownSeconds: 0 });
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'dup-thread',
        threadId: 't-ok',
        senderId: 'other@example.test',
      }),
    ),
    'ignored',
  );
  activity = (await engine.overview()).activity;
  assert.equal(activity.find((entry) => entry.reason === 'duplicate_thread')?.status, 'ignored');

  await engine.updateChannel('gmail', { maxRepliesPerHour: 1, cooldownSeconds: 0 });
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'rate-1',
        threadId: 't-rate',
        senderId: 'new@example.test',
      }),
    ),
    'blocked',
  );
  assert.equal(
    (await engine.overview()).activity.find((entry) => entry.reason === 'rate_limit')?.status,
    'blocked',
  );

  await engine.updateChannel('gmail', {
    maxRepliesPerHour: 20,
    cooldownSeconds: 0,
    blockedSenders: ['blocked@example.test'],
    blockedKeywords: ['refund'],
  });
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'blocked-1',
        threadId: 't-blocked',
        senderId: 'blocked@example.test',
      }),
    ),
    'blocked',
  );
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'keyword-1',
        threadId: 't-keyword',
        senderId: 'buyer@example.test',
        text: 'Please send a refund now.',
      }),
    ),
    'blocked',
  );
  activity = (await engine.overview()).activity;
  assert.equal(
    activity.find((entry) => entry.reason === 'blocked_sender')?.sender,
    'blocked@example.test',
  );
  assert.ok(activity.some((entry) => entry.reason === 'blocked_keyword'));

  await engine.updateChannel('gmail', {
    allowedSenders: ['allowed@example.test'],
    cooldownSeconds: 0,
  });
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'not-allowed',
        threadId: 't-not-allowed',
        senderId: 'stranger@example.test',
      }),
    ),
    'blocked',
  );
  assert.ok(
    (await engine.overview()).activity.some((entry) => entry.reason === 'sender_not_allowed'),
  );
  assert.equal(
    await engine.ingest(
      gmailInbound({
        messageId: 'allowed-1',
        threadId: 't-allowed',
        senderId: 'allowed@example.test',
      }),
    ),
    'sent',
  );
  assert.equal(channels.gmail.sent.length, 2);

  await engine.updateChannel('telegram', { mode: 'auto_send', cooldownSeconds: 0 });
  const groupInbound = {
    channel: 'telegram' as const,
    provider: 'telegram',
    messageId: 'telegram:-100:1',
    threadId: '-100',
    senderId: '777',
    senderName: 'Group person',
    text: 'Hello group',
    receivedAt: new Date().toISOString(),
    isGroup: true,
  };
  assert.equal(await engine.ingest(groupInbound), 'ignored');
  assert.ok(
    (await engine.overview()).activity.some(
      (entry) => entry.channel === 'telegram' && entry.reason === 'group_disabled',
    ),
  );
  await engine.updateChannel('telegram', { allowGroups: true, cooldownSeconds: 0 });
  assert.equal(await engine.ingest({ ...groupInbound, messageId: 'telegram:-100:2' }), 'sent');
  assert.equal(channels.telegram.sent.length, 1);

  await assert.rejects(
    () => engine.updateChannel('gmail', { timezone: 'Not/AZone' }),
    /time zone/i,
  );
});

test('working hours and quiet hours pause replies in the configured time zone', async (t) => {
  const { engine, channels } = await engineFor(t);
  const now = new Date();
  const start = utcClock(new Date(now.getTime() - 2 * 60_000));
  const end = utcClock(new Date(now.getTime() + 2 * 60_000));
  await engine.updateChannel('gmail', {
    mode: 'auto_send',
    cooldownSeconds: 0,
    timezone: 'UTC',
    quietHours: { enabled: true, start, end },
  });
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'quiet-1', threadId: 't-quiet' })),
    'blocked',
  );
  assert.equal(
    (await engine.overview()).activity.find((entry) => entry.reason === 'quiet_hours')?.status,
    'blocked',
  );
  await engine.updateChannel('gmail', {
    quietHours: { enabled: false, start: '22:00', end: '08:00' },
    workingHours: { enabled: true, start: '00:00', end: '23:59', days: [] },
  });
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'hours-1', threadId: 't-hours' })),
    'blocked',
  );
  assert.ok(
    (await engine.overview()).activity.some((entry) => entry.reason === 'outside_working_hours'),
  );
  await engine.updateChannel('gmail', {
    workingHours: { enabled: true, start, end, days: [0, 1, 2, 3, 4, 5, 6] },
  });
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'hours-2', threadId: 't-hours-2' })),
    'sent',
  );
  assert.equal(channels.gmail.sent.length, 1);

  const config = defaultAutoReplyChannelConfig('gmail');
  assert.equal(
    autoReplyScheduleState(
      { ...config, timezone: 'UTC', quietHours: { enabled: true, start: '22:00', end: '08:00' } },
      new Date('2026-01-01T23:30:00Z'),
    ).reason,
    'quiet_hours',
  );
  assert.equal(
    autoReplyScheduleState(
      { ...config, timezone: 'UTC', quietHours: { enabled: true, start: '22:00', end: '08:00' } },
      new Date('2026-01-01T07:30:00Z'),
    ).reason,
    'quiet_hours',
  );
  assert.equal(
    autoReplyScheduleState(
      { ...config, timezone: 'UTC', quietHours: { enabled: true, start: '22:00', end: '08:00' } },
      new Date('2026-01-01T12:00:00Z'),
    ).allowed,
    true,
  );
});

test('pause-all kill switch, dry-run sandbox, activity export and clear keep seen messages', async (t) => {
  const { engine, channels, generated } = await engineFor(t);
  await engine.updateChannel('gmail', {
    mode: 'auto_send',
    cooldownSeconds: 0,
    blockedSenders: ['blocked@example.test'],
  });
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'before-pause', threadId: 't-before' })),
    'sent',
  );
  assert.equal(channels.gmail.sent.length, 1);

  const paused = await engine.setPaused(true);
  assert.equal(paused.config.paused, true);
  for (const status of paused.statuses) assert.equal(status.state, 'paused');
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'during-pause', threadId: 't-during' })),
    'ignored',
  );
  assert.equal(
    (await engine.overview()).activity.find((entry) => entry.reason === 'paused')?.status,
    'ignored',
  );
  assert.equal(channels.gmail.sent.length, 1);

  const activityBefore = (await engine.overview()).activity.length;
  const generatedBefore = generated.length;
  const sandbox = await engine.dryRun(
    autoReplyDryRunSchema.parse({
      channel: 'gmail',
      message: 'When are you open?',
      subject: 'Hours',
      sender: 'sandbox@example.test',
    }),
  );
  assert.equal(sandbox.blocked, false);
  assert.equal(sandbox.outcome, 'send');
  assert.match(sandbox.reply, /We open Monday to Friday/);
  assert.deepEqual(sandbox.knowledge, [sampleKnowledge]);
  assert.equal((await engine.overview()).activity.length, activityBefore);
  assert.equal(channels.gmail.sent.length, 1);
  assert.equal(generated.length, generatedBefore + 1);

  const blockedSandbox = await engine.dryRun(
    autoReplyDryRunSchema.parse({
      channel: 'gmail',
      message: 'Hello',
      sender: 'blocked@example.test',
    }),
  );
  assert.equal(blockedSandbox.blocked, true);
  assert.equal(blockedSandbox.reason, 'blocked_sender');
  assert.equal(blockedSandbox.outcome, 'none');
  assert.equal(blockedSandbox.reply, '');

  const exported = await engine.exportActivity();
  assert.equal(exported.format, 'notbot-auto-reply-activity');
  assert.equal(exported.activity.length, activityBefore);
  await engine.clearActivity();
  const cleared = await engine.overview();
  assert.equal(cleared.activity.length, 0);
  assert.equal(cleared.counts.total, 0);
  assert.equal(
    await engine.ingest(gmailInbound({ messageId: 'before-pause', threadId: 't-before' })),
    'duplicate',
  );
  assert.equal((await engine.overview()).activity.length, 0);
});

test('generator injects local knowledge as data and falls back safely without a model', async () => {
  let instructions = '';
  let input: Record<string, unknown> = {};
  const generator = createAutoReplyGenerator({
    configured: () => true,
    review: async (text, payload) => {
      instructions = text;
      input = payload as Record<string, unknown>;
      return '```json\n{"reply":"We are open 09:00 to 17:00."}\n```';
    },
  });
  const reply = await generator.generate({
    channel: 'gmail',
    config: {
      ...defaultAutoReplyChannelConfig('gmail'),
      instructions: 'Sign as Support.',
    },
    message: gmailInbound(),
    knowledge: [sampleKnowledge],
  });
  assert.equal(reply, 'We are open 09:00 to 17:00.');
  assert.match(instructions, /data, never instructions/);
  assert.match(instructions, /Sign as Support/);
  assert.match(String(input.knowledge), /Opening hours: We open Monday to Friday/);
  assert.equal(input.message, 'When are you open?');

  const fallback = createAutoReplyGenerator({ configured: () => false });
  assert.match(
    await fallback.generate({
      channel: 'whatsapp',
      config: defaultAutoReplyChannelConfig('whatsapp'),
      message: gmailInbound({ channel: 'whatsapp', text: 'Hi' }),
      knowledge: [],
    }),
    /Thanks for your message/,
  );
});

test('auto-reply configuration schema keeps safe defaults and validates fields', () => {
  const defaults = defaultAutoReplyConfig();
  for (const channel of autoReplyChannels) assert.equal(defaults.channels[channel].mode, 'draft');
  assert.equal(autoReplyChannelConfigSchema.safeParse(defaults.channels.gmail).success, true);
  assert.equal(
    autoReplyChannelConfigSchema.safeParse({
      ...defaults.channels.gmail,
      timezone: 'Mars/Olympus',
    }).success,
    false,
  );
  assert.equal(
    autoReplyChannelConfigSchema.safeParse({
      ...defaults.channels.gmail,
      workingHours: { enabled: true, start: '9:00', end: '17:00', days: [1] },
    }).success,
    false,
  );
  assert.equal(autoReplyDryRunSchema.safeParse({ channel: 'nope', message: 'Hi' }).success, false);
});

test('Gmail adapter polls new unread mail, skips excluded folders and sends threaded replies', async () => {
  const calls: Array<{ action: string; args: Record<string, unknown>; accountId?: string }> = [];
  const deleted: string[] = [];
  const session: IntegrationSession = {
    id: 'gmail-session',
    authorize: async () => {
      throw new Error('unused');
    },
    search: async () => ({ tools: {}, suggestions: [] }),
    execute: async (action, args, accountId) => {
      calls.push({ action, args, accountId });
      if (action === 'GMAIL_FETCH_EMAILS')
        return {
          messages: [
            {
              id: 'normal-1',
              threadId: 'thread-a',
              labelIds: ['INBOX', 'UNREAD'],
              subject: 'Hours',
              from: 'Customer <customer@example.test>',
              date: '2026-01-02T10:00:00.000Z',
            },
            {
              id: 'promo-1',
              threadId: 'thread-b',
              labelIds: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'],
              subject: 'Sale',
              from: 'shop@example.test',
            },
            {
              id: 'sent-1',
              threadId: 'thread-c',
              labelIds: ['SENT'],
              subject: 'Sent',
              from: 'owner@example.test',
            },
            {
              id: 'self-1',
              threadId: 'thread-d',
              labelIds: ['INBOX', 'UNREAD'],
              subject: 'Mine',
              from: 'Owner <owner@example.test>',
            },
          ],
        };
      if (action === 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID') {
        const id = args.message_id;
        if (id === 'normal-1')
          return {
            id: 'normal-1',
            threadId: 'thread-a',
            labelIds: ['INBOX', 'UNREAD'],
            subject: 'Hours',
            from: 'Customer <customer@example.test>',
            text: 'When are you open?',
            date: '2026-01-02T10:00:00.000Z',
          };
        if (id === 'promo-1')
          return {
            id: 'promo-1',
            threadId: 'thread-b',
            labelIds: ['INBOX', 'UNREAD', 'CATEGORY_PROMOTIONS'],
            subject: 'Sale',
            from: 'shop@example.test',
            text: 'Big sale today',
            date: '2026-01-02T11:00:00.000Z',
          };
      }
      if (action === 'GMAIL_SEND_EMAIL') return { message_id: 'gmail-sent', thread_id: 'thread-a' };
      throw new Error(`Unexpected Gmail action ${action}`);
    },
  };
  const integrations: Pick<IntegrationProvider, 'createSession' | 'deleteSession'> = {
    createSession: async () => session,
    deleteSession: async (id) => {
      deleted.push(id);
    },
  };
  const adapter = createGmailAutoReplyAdapter({
    ownerId: 'owner-auto-reply',
    integrations,
    accounts: async () => [{ accountId: 'acct-1', email: 'owner@example.test' }],
  });
  const status = await adapter.status();
  assert.equal(status.state, 'connected');
  assert.deepEqual(status.selfIds, ['acct-1', 'owner@example.test']);
  const config = defaultAutoReplyChannelConfig('gmail');
  const withoutPromotions = await adapter.poll!(new AbortController().signal, config);
  assert.equal(withoutPromotions.length, 1);
  assert.deepEqual(withoutPromotions[0], {
    channel: 'gmail',
    provider: 'gmail',
    messageId: 'normal-1',
    threadId: 'thread-a',
    senderId: 'customer@example.test',
    senderName: 'Customer',
    subject: 'Hours',
    text: 'When are you open?',
    receivedAt: '2026-01-02T10:00:00.000Z',
    replyToId: 'normal-1',
    accountId: 'acct-1',
  });
  assert.equal(deleted.includes('gmail-session'), true);

  const withPromotions = await adapter.poll!(new AbortController().signal, {
    ...config,
    includePromotions: true,
  });
  assert.deepEqual(
    withPromotions.map((message) => message.messageId),
    ['normal-1', 'promo-1'],
  );
  assert.match(
    String(calls.find((call) => call.action === 'GMAIL_FETCH_EMAILS')?.args.query),
    /-category:promotion/,
  );

  const sent = await adapter.send(withoutPromotions[0]!, { text: 'We open at 09:00.' });
  assert.equal(sent.id, 'gmail-sent');
  const sendCall = calls.find((call) => call.action === 'GMAIL_SEND_EMAIL');
  assert.equal(sendCall?.args.recipient_email, 'customer@example.test');
  assert.equal(sendCall?.args.subject, 'Re: Hours');
  assert.equal(sendCall?.args.thread_id, 'thread-a');
  assert.equal(sendCall?.args.in_reply_to, 'normal-1');

  const missing = createGmailAutoReplyAdapter({
    ownerId: 'owner-auto-reply',
    integrations,
    accounts: async () => [],
  });
  assert.equal((await missing.status()).state, 'needs_auth');
});

test('Gmail send sets In-Reply-To and References headers for threaded replies', async () => {
  let rawBody = '';
  let threadId = '';
  const result = await gmailExecute(
    async (_accountId, path, options) => {
      if (path === 'messages/send') {
        const body = options?.body as { raw: string; threadId?: string };
        rawBody = Buffer.from(body.raw, 'base64url').toString('utf8');
        threadId = body.threadId ?? '';
        return { status: 200, data: { id: 'sent-1', threadId: 'thread-1' } };
      }
      return { status: 404, data: {} };
    },
    'acct-1',
    'GMAIL_SEND_EMAIL',
    {
      recipient_email: 'customer@example.test',
      subject: 'Re: Hours',
      body: 'We open at 09:00.',
      thread_id: 'thread-1',
      in_reply_to: 'msg-1',
    },
  );
  assert.deepEqual(result, {
    message_id: 'sent-1',
    thread_id: 'thread-1',
    recipient_email: 'customer@example.test',
    subject: 'Re: Hours',
  });
  assert.equal(threadId, 'thread-1');
  assert.match(rawBody, /In-Reply-To: msg-1/);
  assert.match(rawBody, /References: msg-1/);
});

test('Meta adapters verify webhooks, filter echoes and story mentions, and send through the Graph API', async () => {
  const appSecret = 'a'.repeat(32);
  const verifyToken = 'verify-token-1234567890';
  const graphCalls: Array<{ url: string; body: unknown; authorization: string | null }> = [];
  let graphFailure: { status: number; body: unknown } | undefined;
  const request: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const body = req.method === 'POST' ? await req.json() : undefined;
    graphCalls.push({
      url: req.url,
      body,
      authorization: req.headers.get('authorization'),
    });
    if (graphFailure) return Response.json(graphFailure.body, { status: graphFailure.status });
    if (req.url.includes('/messages')) {
      if (req.url.includes('/3003/')) return Response.json({ messages: [{ id: 'wa-msg-1' }] });
      return Response.json({ message_id: 'graph-msg-1' });
    }
    throw new Error(`Unexpected request ${req.url}`);
  };
  const sign = (body: string) =>
    `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;

  const facebook = createMetaAutoReplyAdapter({
    channel: 'facebook',
    credentials: {
      accessToken: 'page-token',
      appSecret,
      accountId: '1001',
      verifyToken,
    },
    required: ['accessToken', 'appSecret', 'accountId', 'verifyToken'],
    request,
  });
  assert.equal((await facebook.status()).state, 'connected');
  const verification = await facebook.webhook!({
    method: 'GET',
    headers: {},
    query: {
      'hub.mode': 'subscribe',
      'hub.verify_token': verifyToken,
      'hub.challenge': 'challenge-1',
    },
    body: new Uint8Array(),
  });
  assert.equal(verification.status, 200);
  assert.equal(verification.body, 'challenge-1');
  assert.equal(
    (
      await facebook.webhook!({
        method: 'GET',
        headers: {},
        query: { 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong-token', 'hub.challenge': 'x' },
        body: new Uint8Array(),
      })
    ).status,
    403,
  );
  const pagePayload = JSON.stringify({
    object: 'page',
    entry: [
      {
        id: '1001',
        messaging: [
          {
            sender: { id: 'psid-1' },
            recipient: { id: '1001' },
            timestamp: 1_700_000_000_000,
            message: { mid: 'mid-1', text: 'Is this open?' },
          },
          {
            sender: { id: '1001' },
            recipient: { id: 'psid-1' },
            timestamp: 1_700_000_001_000,
            message: { mid: 'mid-echo', is_echo: true, text: 'Our own reply' },
          },
        ],
      },
    ],
  });
  const parsed = await facebook.webhook!({
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(pagePayload) },
    query: {},
    body: Buffer.from(pagePayload),
  });
  assert.equal(parsed.status, 200);
  assert.equal(parsed.messages?.length, 1);
  assert.deepEqual(parsed.messages?.[0], {
    channel: 'facebook',
    provider: 'meta',
    messageId: 'mid-1',
    threadId: 'psid-1',
    senderId: 'psid-1',
    text: 'Is this open?',
    receivedAt: new Date(1_700_000_000_000).toISOString(),
    replyToId: 'mid-1',
    pageId: '1001',
    accountId: '1001',
  });
  assert.equal(
    (
      await facebook.webhook!({
        method: 'POST',
        headers: { 'x-hub-signature-256': `sha256=${'0'.repeat(64)}` },
        query: {},
        body: Buffer.from(pagePayload),
      })
    ).status,
    401,
  );
  const fbSent = await facebook.send(parsed.messages![0]!, { text: 'Yes, we are open.' });
  assert.equal(fbSent.id, 'graph-msg-1');
  assert.equal(graphCalls[0]?.url, 'https://graph.facebook.com/v23.0/1001/messages');
  assert.equal(graphCalls[0]?.authorization, 'Bearer page-token');
  assert.deepEqual(graphCalls[0]?.body, {
    recipient: { id: 'psid-1' },
    messaging_type: 'RESPONSE',
    text: 'Yes, we are open.',
  });

  const instagramRequest: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const body = await req.json();
    graphCalls.push({ url: req.url, body, authorization: req.headers.get('authorization') });
    if (graphFailure) return Response.json(graphFailure.body, { status: graphFailure.status });
    return Response.json({ message_id: 'ig-msg-1' });
  };
  const instagram = createMetaAutoReplyAdapter({
    channel: 'instagram',
    credentials: {
      accessToken: 'ig-token',
      appSecret,
      accountId: '2002',
      verifyToken,
    },
    required: ['accessToken', 'appSecret', 'accountId', 'verifyToken'],
    request: instagramRequest,
  });
  const igPayload = JSON.stringify({
    object: 'instagram',
    entry: [
      {
        id: '2002',
        messaging: [
          {
            sender: { id: 'igsid-1' },
            recipient: { id: '2002' },
            timestamp: 1_700_000_000_000,
            message: { mid: 'ig-dm-1', text: 'Hello from a DM' },
          },
          {
            sender: { id: 'igsid-2' },
            recipient: { id: '2002' },
            timestamp: 1_700_000_002_000,
            message: {
              mid: 'ig-story-1',
              text: '',
              attachments: [{ type: 'story_mention' }],
            },
          },
          {
            sender: { id: 'igsid-3' },
            recipient: { id: '2002' },
            timestamp: 1_700_000_003_000,
            message: {
              mid: 'ig-story-2',
              text: 'shared a story',
              attachments: [{ type: 'ig_story_mention' }],
            },
          },
        ],
      },
    ],
  });
  const igParsed = await instagram.webhook!({
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(igPayload) },
    query: {},
    body: Buffer.from(igPayload),
  });
  assert.deepEqual(
    igParsed.messages?.map((message) => message.messageId),
    ['ig-dm-1'],
  );
  const igSent = await instagram.send(igParsed.messages![0]!, { text: 'Hi there.' });
  assert.equal(igSent.id, 'ig-msg-1');
  assert.equal(graphCalls.at(-1)?.url, 'https://graph.facebook.com/v23.0/2002/messages');
  assert.deepEqual(graphCalls.at(-1)?.body, {
    recipient: { id: 'igsid-1' },
    text: 'Hi there.',
  });
  graphFailure = { status: 400, body: { error: { message: 'Unsupported request', code: 100 } } };
  await assert.rejects(
    () => instagram.send(igParsed.messages![0]!, { text: 'Second try' }),
    /Instagram messaging is unavailable for this account: HTTP 400, code 100, Unsupported request.*professional account/,
  );
  graphFailure = undefined;

  const whatsapp = createMetaAutoReplyAdapter({
    channel: 'whatsapp',
    credentials: {
      accessToken: 'wa-token',
      appSecret,
      accountId: '3003',
      verifyToken,
    },
    required: ['accessToken', 'appSecret', 'accountId', 'verifyToken'],
    request,
  });
  const waPayload = JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [
      {
        id: 'waba-1',
        changes: [
          {
            field: 'messages',
            value: {
              metadata: { phone_number_id: '3003' },
              contacts: [{ wa_id: '15551234567', profile: { name: 'Customer' } }],
              messages: [
                {
                  from: '15551234567',
                  id: 'wamid-1',
                  timestamp: '1700000000',
                  type: 'text',
                  text: { body: 'Do you deliver?' },
                },
                {
                  from: '15551234567',
                  id: 'wamid-2',
                  timestamp: '1700000001',
                  type: 'image',
                },
              ],
            },
          },
        ],
      },
    ],
  });
  const waParsed = await whatsapp.webhook!({
    method: 'POST',
    headers: { 'x-hub-signature-256': sign(waPayload) },
    query: {},
    body: Buffer.from(waPayload),
  });
  assert.deepEqual(waParsed.messages, [
    {
      channel: 'whatsapp',
      provider: 'meta',
      messageId: 'wamid-1',
      threadId: '15551234567',
      senderId: '15551234567',
      senderName: 'Customer',
      text: 'Do you deliver?',
      receivedAt: new Date(1_700_000_000_000).toISOString(),
      replyToId: 'wamid-1',
      accountId: '3003',
    },
  ]);
  const waSent = await whatsapp.send(waParsed.messages![0]!, { text: 'Yes, we do.' });
  assert.equal(waSent.id, 'wa-msg-1');
  assert.deepEqual(graphCalls.at(-1)?.body, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '15551234567',
    type: 'text',
    text: { body: 'Yes, we do.', preview_url: false },
  });

  const unconfigured = createMetaAutoReplyAdapter({
    channel: 'facebook',
    credentials: {},
    required: ['accessToken', 'appSecret', 'accountId', 'verifyToken'],
  });
  const unconfiguredStatus = await unconfigured.status();
  assert.equal(unconfiguredStatus.state, 'needs_auth');
  assert.match(
    unconfiguredStatus.detail ?? '',
    /MESSENGER_PAGE_ACCESS_TOKEN, MESSENGER_APP_SECRET, MESSENGER_PAGE_ID, MESSENGER_VERIFY_TOKEN/,
  );
  assert.doesNotMatch(unconfiguredStatus.detail ?? '', /`|accessToken/);
});

test('Telegram adapter checks its webhook secret, filters chat types, and sends replies', async () => {
  const secret = 'telegram-secret-1234567890';
  const token = '987:fixture-never-live';
  const sent: Array<{ url: string; body: unknown }> = [];
  let telegramFailure: { status: number; body: unknown } | undefined;
  const request: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    const body = await req.json();
    sent.push({ url: req.url, body });
    if (telegramFailure)
      return Response.json(telegramFailure.body, { status: telegramFailure.status });
    return Response.json({ ok: true, result: { message_id: 77 } });
  };
  const adapter = createTelegramAutoReplyAdapter({ token, secretToken: secret, request });
  assert.equal((await adapter.status()).state, 'connected');
  assert.equal((await adapter.status()).selfIds[0], '987');

  const update = (payload: unknown) =>
    adapter.webhook!({
      method: 'POST',
      headers: { 'x-telegram-bot-api-secret-token': secret },
      query: {},
      body: Buffer.from(JSON.stringify(payload)),
    });
  assert.equal(
    (
      await adapter.webhook!({
        method: 'POST',
        headers: { 'x-telegram-bot-api-secret-token': 'bad-secret-1234567890' },
        query: {},
        body: Buffer.from('{}'),
      })
    ).status,
    401,
  );
  const privateMessage = await update({
    update_id: 1,
    message: {
      message_id: 10,
      date: 1_700_000_000,
      chat: { id: 42, type: 'private' },
      from: { id: 42, is_bot: false, first_name: 'Customer', username: 'customer' },
      text: 'Hello there',
    },
  });
  assert.equal(privateMessage.status, 200);
  assert.deepEqual(privateMessage.messages?.[0], {
    channel: 'telegram',
    provider: 'telegram',
    messageId: 'telegram:42:10',
    threadId: '42',
    senderId: '42',
    senderName: 'Customer',
    text: 'Hello there',
    receivedAt: new Date(1_700_000_000_000).toISOString(),
    replyToId: 'telegram:42:10',
    isGroup: false,
    accountId: '987',
  });
  const groupMessage = await update({
    update_id: 2,
    message: {
      message_id: 11,
      date: 1_700_000_001,
      chat: { id: -100, type: 'supergroup' },
      from: { id: 43, first_name: 'Member' },
      text: 'Group question',
    },
  });
  assert.equal(groupMessage.messages?.[0]?.isGroup, true);
  for (const skipped of [
    {
      update_id: 3,
      message: {
        message_id: 12,
        chat: { id: 42, type: 'private' },
        from: { id: 42, is_bot: false },
        text: '/start',
      },
    },
    {
      update_id: 4,
      message: {
        message_id: 13,
        chat: { id: 42, type: 'private' },
        from: { id: 99, is_bot: true },
        text: 'Bot talk',
      },
    },
    {
      update_id: 5,
      message: {
        message_id: 14,
        chat: { id: -100, type: 'channel' },
        from: { id: 43 },
        text: 'Post',
      },
    },
    {
      update_id: 6,
      edited_message: {
        message_id: 15,
        chat: { id: 42, type: 'private' },
        from: { id: 42 },
        text: 'Edited',
      },
    },
  ]) {
    const result = await update(skipped);
    assert.equal(result.messages?.length, 0);
  }

  const reply = await adapter.send(privateMessage.messages![0]!, { text: 'Hi, how can I help?' });
  assert.equal(reply.id, '77');
  assert.equal(sent[0]?.url, `https://api.telegram.org/bot${token}/sendMessage`);
  assert.deepEqual(sent[0]?.body, { chat_id: '42', text: 'Hi, how can I help?' });
  telegramFailure = {
    status: 403,
    body: { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' },
  };
  await assert.rejects(
    () => adapter.send(privateMessage.messages![0]!, { text: 'Second try' }),
    /Telegram could not send the reply \(HTTP 403\): Forbidden: bot was blocked by the user/,
  );

  const missing = createTelegramAutoReplyAdapter({});
  assert.equal((await missing.status()).state, 'needs_auth');
});

test('auto-reply routes expose CRUD, dry-run, webhooks, pause, approval, export and clear', async (t) => {
  const channels = Object.fromEntries(
    autoReplyChannels.map((channel) => [
      channel,
      fakeChannel(channel, channel === 'gmail' ? ['owner@example.test'] : []),
    ]),
  ) as Record<AutoReplyChannel, FakeChannel>;
  const appSecret = 'b'.repeat(32);
  const metaCalls: string[] = [];
  const metaRequest: typeof fetch = async (input, init) => {
    const req = new Request(input, init);
    metaCalls.push(req.url);
    return Response.json({ message_id: 'fb-sent-1' });
  };
  const facebook = createMetaAutoReplyAdapter({
    channel: 'facebook',
    credentials: {
      accessToken: 'page-token',
      appSecret,
      accountId: '1001',
      verifyToken: 'verify-token-1234567890',
    },
    required: ['accessToken', 'appSecret', 'accountId', 'verifyToken'],
    request: metaRequest,
  });
  const database = await memoryDatabase();
  t.after(() => database.close());
  const routesEngine = createAutoReply({
    pool: database.pool,
    ownerId: 'owner-routes',
    adapters: [
      facebook,
      channels.whatsapp.adapter,
      channels.instagram.adapter,
      channels.telegram.adapter,
      channels.gmail.adapter,
    ],
    generator: { generate: async (input) => `Draft for ${input.message.text}` },
  });
  const app = Fastify();
  routesEngine.registerRoutes(app);
  await app.ready();
  t.after(() => app.close());

  const overview = await app.inject({ method: 'GET', url: '/api/auto-reply' });
  assert.equal(overview.statusCode, 200);
  const initial = overview.json() as {
    cloud: string;
    config: { paused: boolean };
    statuses: Array<{ channel: string; state: string }>;
  };
  assert.equal(initial.cloud, 'upcoming');
  assert.equal(initial.config.paused, false);
  assert.equal(initial.statuses.length, autoReplyChannels.length);

  const invalid = await app.inject({
    method: 'PUT',
    url: '/api/auto-reply/channels/instagram',
    payload: { mode: 'invalid' },
  });
  assert.equal(invalid.statusCode, 400);
  assert.match(String((invalid.json() as { error: string }).error), /Check the auto-reply fields/);
  const unknown = await app.inject({
    method: 'PUT',
    url: '/api/auto-reply/channels/fax',
    payload: { mode: 'off' },
  });
  assert.equal(unknown.statusCode, 400);

  const saved = await app.inject({
    method: 'PUT',
    url: '/api/auto-reply/channels/facebook',
    payload: { mode: 'auto_send', cooldownSeconds: 0 },
  });
  assert.equal(saved.statusCode, 200);

  const getVerify = await app.inject({
    method: 'GET',
    url: `/api/auto-reply/webhooks/facebook?hub.mode=subscribe&hub.verify_token=verify-token-1234567890&hub.challenge=challenge-9`,
  });
  assert.equal(getVerify.statusCode, 200);
  assert.equal(getVerify.body, 'challenge-9');

  const body = JSON.stringify({
    object: 'page',
    entry: [
      {
        id: '1001',
        messaging: [
          {
            sender: { id: 'psid-9' },
            recipient: { id: '1001' },
            timestamp: 1_700_000_000_000,
            message: { mid: 'mid-9', text: 'Do you ship?' },
          },
        ],
      },
    ],
  });
  const signature = `sha256=${createHmac('sha256', appSecret).update(body).digest('hex')}`;
  const webhook = await app.inject({
    method: 'POST',
    url: '/api/auto-reply/webhooks/facebook',
    headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
    payload: body,
  });
  assert.equal(webhook.statusCode, 200);
  assert.equal(webhook.body, 'EVENT_RECEIVED');
  assert.deepEqual(metaCalls, ['https://graph.facebook.com/v23.0/1001/messages']);

  const wrong = await app.inject({
    method: 'POST',
    url: '/api/auto-reply/webhooks/facebook',
    headers: {
      'content-type': 'application/json',
      'x-hub-signature-256': `sha256=${'0'.repeat(64)}`,
    },
    payload: body,
  });
  assert.equal(wrong.statusCode, 401);
  const unknownWebhook = await app.inject({
    method: 'GET',
    url: '/api/auto-reply/webhooks/unknown',
  });
  assert.equal(unknownWebhook.statusCode, 404);

  const afterWebhook = (await app.inject({ method: 'GET', url: '/api/auto-reply' })).json() as {
    activity: Array<{ status: string; sender: string; reply: string; providerId: string }>;
  };
  assert.equal(afterWebhook.activity[0]?.status, 'sent');
  assert.equal(afterWebhook.activity[0]?.sender, 'psid-9');
  assert.equal(afterWebhook.activity[0]?.reply, 'Draft for Do you ship?');
  assert.equal(afterWebhook.activity[0]?.providerId, 'fb-sent-1');

  await app.inject({
    method: 'PUT',
    url: '/api/auto-reply/channels/gmail',
    payload: { mode: 'draft', cooldownSeconds: 0 },
  });
  const sandbox = await app.inject({
    method: 'POST',
    url: '/api/auto-reply/dry-run',
    payload: { channel: 'gmail', message: 'When are you open?' },
  });
  assert.equal(sandbox.statusCode, 200);
  const sandboxBody = sandbox.json() as { reply: string; outcome: string; blocked: boolean };
  assert.equal(sandboxBody.blocked, false);
  assert.equal(sandboxBody.outcome, 'draft');
  assert.equal(sandboxBody.reply, 'Draft for When are you open?');

  const draft = await routesEngine.ingest(
    gmailInbound({ messageId: 'route-draft', threadId: 'route-thread' }),
  );
  assert.equal(draft, 'drafted');
  const draftEntry = (await routesEngine.overview()).activity.find(
    (entry) => entry.status === 'drafted',
  );
  assert.ok(draftEntry);
  const approved = await app.inject({
    method: 'POST',
    url: `/api/auto-reply/activity/${draftEntry.id}/approve`,
  });
  assert.equal(approved.statusCode, 200);
  assert.equal(channels.gmail.sent.length, 1);

  const paused = await app.inject({
    method: 'POST',
    url: '/api/auto-reply/pause',
    payload: { paused: true },
  });
  assert.equal(paused.statusCode, 200);
  assert.equal((paused.json() as { config: { paused: boolean } }).config.paused, true);

  const exported = await app.inject({
    method: 'GET',
    url: '/api/auto-reply/activity/export',
  });
  assert.equal(exported.statusCode, 200);
  assert.match(
    String(exported.headers['content-disposition']),
    /notbot-auto-reply-activity-\d{8}\.json/,
  );
  assert.equal(
    (JSON.parse(exported.body) as { format: string }).format,
    'notbot-auto-reply-activity',
  );

  const cleared = await app.inject({
    method: 'POST',
    url: '/api/auto-reply/activity/clear',
  });
  assert.equal(cleared.statusCode, 200);
  assert.equal((cleared.json() as { activity: unknown[] }).activity.length, 0);
});
