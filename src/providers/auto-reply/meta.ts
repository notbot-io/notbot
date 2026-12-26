import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type {
  AutoReplyAdapter,
  AutoReplyInbound,
  AutoReplyWebhookRequest,
  AutoReplyWebhookResult,
} from '../../ports/auto-reply.ts';

type MetaChannel = 'facebook' | 'instagram' | 'whatsapp';

export interface MetaCredentials {
  accessToken?: string;
  appSecret?: string;
  accountId?: string;
  verifyToken?: string;
}

const graphBase = 'https://graph.facebook.com/v23.0';
const channelNames: Record<MetaChannel, string> = {
  facebook: 'Facebook Messenger',
  instagram: 'Instagram',
  whatsapp: 'WhatsApp',
};
const channelEnv: Record<MetaChannel, Record<string, string>> = {
  facebook: {
    accessToken: 'MESSENGER_PAGE_ACCESS_TOKEN',
    appSecret: 'MESSENGER_APP_SECRET',
    accountId: 'MESSENGER_PAGE_ID',
    verifyToken: 'MESSENGER_VERIFY_TOKEN',
  },
  instagram: {
    accessToken: 'INSTAGRAM_ACCESS_TOKEN',
    appSecret: 'INSTAGRAM_APP_SECRET',
    accountId: 'INSTAGRAM_ACCOUNT_ID',
    verifyToken: 'INSTAGRAM_VERIFY_TOKEN',
  },
  whatsapp: {
    accessToken: 'WHATSAPP_ACCESS_TOKEN',
    appSecret: 'WHATSAPP_APP_SECRET',
    accountId: 'WHATSAPP_PHONE_NUMBER_ID',
    verifyToken: 'WHATSAPP_VERIFY_TOKEN',
  },
};

function headerValue(
  headers: Record<string, string | string[] | undefined>,
  name: string,
): string | undefined {
  const value = headers[name.toLowerCase()] ?? headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function clean(value: string, limit = 400) {
  return value
    .replace(/[\u0000-\u001f]/g, ' ')
    .trim()
    .slice(0, limit);
}

function sameSecret(expected: string, provided: string) {
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  return left.length === right.length && timingSafeEqual(left, right);
}

function validSignature(secret: string, body: Uint8Array, signature: string | undefined) {
  if (!signature?.startsWith('sha256=')) return false;
  const provided = signature.slice(7).toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(provided)) return false;
  const expected = createHmac('sha256', secret).update(body).digest('hex');
  return timingSafeEqual(Buffer.from(provided, 'hex'), Buffer.from(expected, 'hex'));
}

function isoTime(value: unknown) {
  const number =
    typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(number) || number <= 0) return new Date().toISOString();
  const date = new Date(number > 1e12 ? number : number * 1000);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

function fallbackId(parts: unknown[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 32);
}

const envelopeSchema = z
  .object({
    object: z.string().max(64),
    entry: z
      .array(
        z
          .object({
            id: z.string().max(200).optional(),
            time: z.number().optional(),
            messaging: z.array(z.unknown()).max(200).optional(),
            changes: z.array(z.unknown()).max(200).optional(),
          })
          .passthrough(),
      )
      .max(100),
  })
  .passthrough();

const messagingSchema = z
  .object({
    sender: z.object({ id: z.string().min(1).max(200) }),
    recipient: z.object({ id: z.string().min(1).max(200) }).optional(),
    timestamp: z.union([z.number(), z.string()]).optional(),
    message: z
      .object({
        mid: z.string().min(1).max(300).optional(),
        is_echo: z.boolean().optional(),
        is_deleted: z.boolean().optional(),
        text: z.string().max(10_000).optional(),
        attachments: z
          .array(z.object({ type: z.string().max(100) }).passthrough())
          .max(20)
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

const whatsappChangeSchema = z
  .object({
    field: z.string().max(100),
    value: z
      .object({
        metadata: z
          .object({
            phone_number_id: z.string().max(100).optional(),
          })
          .passthrough()
          .optional(),
        contacts: z
          .array(
            z
              .object({
                wa_id: z.string().max(100).optional(),
                profile: z
                  .object({ name: z.string().max(200).optional() })
                  .passthrough()
                  .optional(),
              })
              .passthrough(),
          )
          .max(100)
          .optional(),
        messages: z.array(z.unknown()).max(100).optional(),
      })
      .passthrough(),
  })
  .passthrough();

const whatsappMessageSchema = z
  .object({
    from: z.string().min(1).max(64),
    id: z.string().min(1).max(300),
    timestamp: z.string().max(32).optional(),
    type: z.string().max(40),
    text: z.object({ body: z.string().max(10_000) }).optional(),
    button: z.object({ text: z.string().max(10_000).optional() }).optional(),
    interactive: z
      .object({
        button_reply: z.object({ title: z.string().max(4000).optional() }).optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

function parseMessaging(
  channel: 'facebook' | 'instagram',
  envelope: z.infer<typeof envelopeSchema>,
) {
  const messages: AutoReplyInbound[] = [];
  for (const entry of envelope.entry) {
    for (const event of entry.messaging ?? []) {
      const parsed = messagingSchema.safeParse(event);
      if (!parsed.success) continue;
      const { sender, recipient, timestamp, message } = parsed.data;
      if (!message || message.is_deleted || message.is_echo) continue;
      const text = (message.text ?? '').trim();
      if (!text) continue;
      if (
        channel === 'instagram' &&
        (message.attachments ?? []).some((attachment) =>
          /story|mention|reaction|like|read|delivery/i.test(attachment.type),
        )
      )
        continue;
      if (recipient?.id && sender.id === recipient.id) continue;
      messages.push({
        channel,
        provider: 'meta',
        messageId: message.mid ?? fallbackId([channel, sender.id, timestamp ?? '', text]),
        threadId: sender.id,
        senderId: sender.id,
        text: text.slice(0, 8000),
        receivedAt: isoTime(timestamp ?? entry.time),
        replyToId: message.mid,
        ...(recipient?.id ? { pageId: recipient.id, accountId: recipient.id } : {}),
      });
    }
  }
  return messages;
}

function parseWhatsApp(envelope: z.infer<typeof envelopeSchema>, fallbackAccountId?: string) {
  const messages: AutoReplyInbound[] = [];
  for (const entry of envelope.entry) {
    for (const change of entry.changes ?? []) {
      const parsed = whatsappChangeSchema.safeParse(change);
      if (!parsed.success || parsed.data.field !== 'messages') continue;
      const value = parsed.data.value;
      const accountId = value.metadata?.phone_number_id ?? fallbackAccountId;
      for (const raw of value.messages ?? []) {
        const message = whatsappMessageSchema.safeParse(raw);
        if (!message.success) continue;
        const text = (
          message.data.type === 'text'
            ? (message.data.text?.body ?? '')
            : message.data.type === 'button'
              ? (message.data.button?.text ?? '')
              : message.data.type === 'interactive'
                ? (message.data.interactive?.button_reply?.title ?? '')
                : ''
        ).trim();
        if (!text) continue;
        const contact = value.contacts?.find((item) => item.wa_id === message.data.from);
        const senderName = contact?.profile?.name?.trim();
        messages.push({
          channel: 'whatsapp',
          provider: 'meta',
          messageId: message.data.id,
          threadId: message.data.from,
          senderId: message.data.from,
          ...(senderName ? { senderName } : {}),
          text: text.slice(0, 8000),
          receivedAt: isoTime(message.data.timestamp ?? entry.time),
          replyToId: message.data.id,
          ...(accountId ? { accountId } : {}),
        });
      }
    }
  }
  return messages;
}

export function createMetaAutoReplyAdapter(options: {
  channel: MetaChannel;
  credentials: MetaCredentials;
  required: string[];
  request?: typeof fetch;
}): AutoReplyAdapter {
  const { channel, credentials } = options;
  const request = options.request ?? fetch;
  const name = channelNames[channel];

  async function graph(path: string, payload: unknown, signal?: AbortSignal) {
    if (!credentials.accessToken)
      throw new Error(
        `${name} is not connected. Add the access token to .env, then restart NotBot.`,
      );
    const bounded = AbortSignal.timeout(20_000);
    const response = await request(`${graphBase}/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credentials.accessToken}`,
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: signal ? AbortSignal.any([signal, bounded]) : bounded,
      redirect: 'error',
    }).catch((error: unknown) => {
      signal?.throwIfAborted();
      throw new Error(
        `Meta could not be reached: ${error instanceof Error ? error.message.slice(0, 300) : 'network error'}`,
      );
    });
    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = {};
    }
    if (!response.ok) {
      const failure = z
        .object({
          error: z
            .object({
              message: z.string().max(2000).optional(),
              code: z.number().optional(),
            })
            .optional(),
        })
        .passthrough()
        .safeParse(data);
      const code = failure.success ? failure.data.error?.code : undefined;
      const reason = failure.success
        ? failure.data.error?.message
            ?.replace(/[\u0000-\u001f]/g, ' ')
            .trim()
            .slice(0, 300)
        : undefined;
      const detail = [`HTTP ${response.status}`, code ? `code ${code}` : undefined, reason]
        .filter(Boolean)
        .join(', ');
      if (
        channel === 'instagram' &&
        ((code !== undefined && [10, 200, 230].includes(code)) ||
          /unsupported|professional|tier|not supported|permission|ig account/i.test(reason ?? ''))
      )
        throw new Error(
          `Instagram messaging is unavailable for this account: ${detail}. Instagram DMs need a professional account linked to a Facebook Page with messaging access.`,
        );
      throw new Error(`Meta could not send the ${name} reply (${detail}).`);
    }
    return data;
  }

  async function webhook(requestValue: AutoReplyWebhookRequest): Promise<AutoReplyWebhookResult> {
    if (requestValue.method === 'GET') {
      const query =
        requestValue.query && typeof requestValue.query === 'object'
          ? (requestValue.query as Record<string, unknown>)
          : {};
      const nested =
        query.hub && typeof query.hub === 'object' ? (query.hub as Record<string, unknown>) : {};
      const pick = (key: string) => {
        const value = query[`hub.${key}`] ?? nested[key];
        return typeof value === 'string'
          ? value
          : Array.isArray(value) && typeof value[0] === 'string'
            ? value[0]
            : undefined;
      };
      if (!credentials.verifyToken)
        return { status: 503, body: { error: 'Webhook verification is not configured.' } };
      const mode = pick('mode');
      const token = pick('verify_token');
      const challenge = pick('challenge');
      if (mode === 'subscribe' && token && sameSecret(credentials.verifyToken, token) && challenge)
        return {
          status: 200,
          body: challenge.slice(0, 500),
          contentType: 'text/plain; charset=utf-8',
        };
      return { status: 403, body: { error: 'Webhook verification failed.' } };
    }
    if (requestValue.method !== 'POST')
      return { status: 405, body: { error: 'Method not allowed.' } };
    if (!credentials.appSecret)
      return { status: 503, body: { error: 'Webhook signature checking is not configured.' } };
    const signature = headerValue(requestValue.headers, 'x-hub-signature-256');
    if (!validSignature(credentials.appSecret, requestValue.body, signature))
      return { status: 401, body: { error: 'Invalid webhook signature.' } };
    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.from(requestValue.body).toString('utf8'));
    } catch {
      return { status: 400, body: { error: 'Webhook body is not valid JSON.' } };
    }
    const envelope = envelopeSchema.safeParse(raw);
    if (!envelope.success)
      return { status: 400, body: { error: 'Webhook body is not a Meta event.' } };
    const messages =
      channel === 'whatsapp'
        ? parseWhatsApp(envelope.data, credentials.accountId)
        : parseMessaging(channel, envelope.data);
    return {
      status: 200,
      body: 'EVENT_RECEIVED',
      contentType: 'text/plain; charset=utf-8',
      messages,
    };
  }

  return {
    channel,
    async status() {
      const missing = options.required
        .filter((field) => {
          if (field === 'accessToken') return !credentials.accessToken;
          if (field === 'appSecret') return !credentials.appSecret;
          if (field === 'accountId') return !credentials.accountId;
          if (field === 'verifyToken') return !credentials.verifyToken;
          return false;
        })
        .map((field) => channelEnv[channel][field] ?? field);
      if (missing.length)
        return {
          state: 'needs_auth',
          detail: `Set ${missing.join(', ')} in .env, then restart NotBot.`,
          selfIds: [],
        };
      return {
        state: 'connected',
        detail: 'Webhook and send API are configured.',
        ...(credentials.accountId ? { account: credentials.accountId } : {}),
        selfIds: credentials.accountId ? [credentials.accountId] : [],
      };
    },
    webhook,
    async send(message, reply, signal) {
      if (channel === 'facebook') {
        const pageId = message.pageId ?? credentials.accountId;
        if (!pageId || !/^\d{1,30}$/.test(pageId))
          throw new Error('The Facebook Page ID is not configured for this reply.');
        const result = z
          .object({ message_id: z.string().min(1).max(300) })
          .passthrough()
          .parse(
            await graph(
              `${pageId}/messages`,
              { recipient: { id: message.senderId }, messaging_type: 'RESPONSE', text: reply.text },
              signal,
            ),
          );
        return { id: result.message_id };
      }
      if (channel === 'instagram') {
        if (!credentials.accountId || !/^\d{1,30}$/.test(credentials.accountId))
          throw new Error('The Instagram account ID is not configured.');
        const result = z
          .object({ message_id: z.string().min(1).max(300) })
          .passthrough()
          .parse(
            await graph(
              `${credentials.accountId}/messages`,
              { recipient: { id: message.senderId }, text: reply.text },
              signal,
            ),
          );
        return { id: result.message_id };
      }
      if (!credentials.accountId || !/^\d{1,30}$/.test(credentials.accountId))
        throw new Error('The WhatsApp phone number ID is not configured.');
      const result = z
        .object({ messages: z.array(z.object({ id: z.string().min(1).max(300) })).min(1) })
        .passthrough()
        .parse(
          await graph(
            `${credentials.accountId}/messages`,
            {
              messaging_product: 'whatsapp',
              recipient_type: 'individual',
              to: message.senderId,
              type: 'text',
              text: { body: reply.text, preview_url: false },
            },
            signal,
          ),
        );
      return { id: result.messages[0]!.id };
    },
  };
}
