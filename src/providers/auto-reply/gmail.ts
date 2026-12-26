import { z } from 'zod';
import type { AutoReplyAdapter, AutoReplyInbound } from '../../ports/auto-reply.ts';
import type { IntegrationProvider } from '../../ports/integrations.ts';
import type { AutoReplyChannelConfig } from '../../shared/auto-reply.ts';
import { gmailAddress } from '../local/gmail.ts';

const gmailId = /^[a-zA-Z0-9_-]{1,200}$/;

const metadataSchema = z
  .object({
    id: z.string().regex(gmailId),
    threadId: z.string().regex(gmailId),
    labelIds: z.array(z.string().max(100)).max(100).optional(),
    date: z.string().max(200).optional(),
    subject: z.string().max(2000).default(''),
    from: z.string().max(2000).default(''),
    snippet: z.string().max(10_000).optional(),
  })
  .passthrough();

const fullSchema = metadataSchema.extend({
  text: z.string().max(100_000).optional(),
});

const listSchema = z.object({
  messages: z.array(metadataSchema).max(100).default([]),
});

const sentSchema = z.object({
  message_id: z.string().regex(gmailId),
});

function bounded(value: unknown, limit = 400) {
  const text = value instanceof Error ? value.message : String(value ?? 'Unknown error.');
  return text
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, limit);
}

function senderName(from: string) {
  const match = /^\s*"?([^"<]*?)"?\s*</.exec(from);
  const name = match?.[1]?.trim();
  return name && !name.includes('@') ? name : undefined;
}

function replySubject(subject?: string) {
  const base = (subject ?? '')
    .trim()
    .replace(/^(?:(?:re|fwd?):\s*)+/i, '')
    .slice(0, 880);
  return base ? `Re: ${base}` : 'Re: your message';
}

function gmailQuery(config: AutoReplyChannelConfig) {
  const filters = [
    'is:unread',
    'in:inbox',
    '-in:draft',
    '-in:sent',
    '-in:spam',
    '-in:trash',
    '-from:me',
  ];
  if (!config.includePromotions) filters.push('-category:promotion');
  return filters.join(' ');
}

export function createGmailAutoReplyAdapter(options: {
  ownerId: string;
  integrations: Pick<IntegrationProvider, 'createSession' | 'deleteSession'>;
  accounts: () => Promise<Array<{ accountId: string; email?: string }>>;
}): AutoReplyAdapter {
  async function withSession<T>(
    accountIds: string[],
    signal: AbortSignal | undefined,
    operation: (session: Awaited<ReturnType<IntegrationProvider['createSession']>>) => Promise<T>,
  ) {
    const session = await options.integrations.createSession(
      options.ownerId,
      { gmail: accountIds },
      signal,
    );
    try {
      return await operation(session);
    } finally {
      await options.integrations.deleteSession(session.id).catch(() => {});
    }
  }

  return {
    channel: 'gmail',
    async status() {
      try {
        const accounts = await options.accounts();
        if (!accounts.length)
          return {
            state: 'needs_auth',
            detail: 'Connect Gmail in Apps to use Gmail auto-reply.',
            selfIds: [],
          };
        return {
          state: 'connected',
          detail: 'Gmail is connected on this computer.',
          ...(accounts[0]?.email ? { account: accounts[0].email } : {}),
          selfIds: accounts.flatMap((account) => [
            account.accountId,
            ...(account.email ? [account.email] : []),
          ]),
        };
      } catch (error) {
        return { state: 'error', detail: bounded(error), selfIds: [] };
      }
    },
    async poll(signal, config) {
      const accounts = (await options.accounts()).slice(0, 3);
      const messages: AutoReplyInbound[] = [];
      const selfEmails = new Set(
        accounts.flatMap((account) => (account.email ? [account.email.toLowerCase()] : [])),
      );
      for (const account of accounts) {
        if (messages.length >= 10) break;
        signal.throwIfAborted();
        await withSession([account.accountId], signal, async (session) => {
          const listed = listSchema.parse(
            await session.execute(
              'GMAIL_FETCH_EMAILS',
              { query: gmailQuery(config), max_results: 10 },
              account.accountId,
              signal,
            ),
          );
          for (const metadata of listed.messages) {
            if (messages.length >= 10) break;
            const labels = metadata.labelIds ?? [];
            if (labels.some((label) => ['DRAFT', 'SENT', 'SPAM', 'TRASH'].includes(label)))
              continue;
            if (labels.length && !labels.includes('INBOX')) continue;
            if (!config.includePromotions && labels.includes('CATEGORY_PROMOTIONS')) continue;
            const sender = gmailAddress(metadata.from);
            if (!sender || selfEmails.has(sender)) continue;
            signal.throwIfAborted();
            const full = fullSchema.parse(
              await session.execute(
                'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
                { message_id: metadata.id },
                account.accountId,
                signal,
              ),
            );
            const text = (full.text ?? metadata.snippet ?? '').trim();
            if (!text) continue;
            messages.push({
              channel: 'gmail',
              provider: 'gmail',
              messageId: full.id,
              threadId: full.threadId,
              senderId: sender,
              ...(senderName(full.from || metadata.from)
                ? { senderName: senderName(full.from || metadata.from) }
                : {}),
              subject: (full.subject || metadata.subject || '').slice(0, 500),
              text: text.slice(0, 8000),
              receivedAt: full.date || metadata.date || new Date().toISOString(),
              replyToId: full.id,
              accountId: account.accountId,
            });
          }
        });
      }
      return messages;
    },
    async send(message, reply, signal) {
      const accounts = await options.accounts();
      const accountId =
        message.accountId && accounts.some((account) => account.accountId === message.accountId)
          ? message.accountId
          : accounts[0]?.accountId;
      if (!accountId)
        throw new Error('Connect Gmail in Apps before NotBot can send a Gmail reply.');
      return withSession([accountId], signal, async (session) => {
        const result = await session.execute(
          'GMAIL_SEND_EMAIL',
          {
            recipient_email: message.senderId,
            subject: replySubject(message.subject),
            body: reply.text,
            thread_id: message.threadId,
            in_reply_to: message.messageId,
          },
          accountId,
          signal,
        );
        const parsed = sentSchema.safeParse(result);
        if (!parsed.success) throw new Error('Gmail did not confirm the sent reply.');
        return { id: parsed.data.message_id };
      });
    },
  };
}
