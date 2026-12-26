import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type {
  AutoReplyAdapter,
  AutoReplyInbound,
  AutoReplyWebhookRequest,
  AutoReplyWebhookResult,
} from '../../ports/auto-reply.ts';

const botTokenPattern = /^\d+:[A-Za-z0-9_-]{10,}$/;
const secretPattern = /^[A-Za-z0-9_-]{16,256}$/;

function sameSecret(expected: string, provided: string) {
  const left = Buffer.from(expected);
  const right = Buffer.from(provided);
  return left.length === right.length && timingSafeEqual(left, right);
}

const updateSchema = z
  .object({
    update_id: z.number().optional(),
    message: z.unknown().optional(),
  })
  .passthrough();

const messageSchema = z
  .object({
    message_id: z.number().int().positive(),
    date: z.number().optional(),
    chat: z.object({
      id: z.number().int(),
      type: z.string().max(40),
    }),
    from: z
      .object({
        id: z.number().int(),
        is_bot: z.boolean().optional(),
        first_name: z.string().max(200).optional(),
        last_name: z.string().max(200).optional(),
        username: z.string().max(200).optional(),
      })
      .optional(),
    text: z.string().max(10_000).optional(),
  })
  .passthrough();

export function createTelegramAutoReplyAdapter(options: {
  token?: string;
  secretToken?: string;
  request?: typeof fetch;
  apiBase?: string;
}): AutoReplyAdapter {
  const request = options.request ?? fetch;
  const apiBase = (options.apiBase ?? 'https://api.telegram.org').replace(/\/+$/, '');

  async function webhook(requestValue: AutoReplyWebhookRequest): Promise<AutoReplyWebhookResult> {
    if (requestValue.method !== 'POST')
      return { status: 405, body: { error: 'Method not allowed.' } };
    if (!options.secretToken || !secretPattern.test(options.secretToken))
      return { status: 503, body: { error: 'The Telegram webhook secret is not configured.' } };
    const presented =
      requestValue.headers['x-telegram-bot-api-secret-token'] ??
      requestValue.headers['X-Telegram-Bot-Api-Secret-Token'];
    const value = Array.isArray(presented) ? presented[0] : presented;
    if (!value || !sameSecret(options.secretToken, value))
      return { status: 401, body: { error: 'Invalid webhook secret.' } };
    let raw: unknown;
    try {
      raw = JSON.parse(Buffer.from(requestValue.body).toString('utf8'));
    } catch {
      return { status: 400, body: { error: 'Webhook body is not valid JSON.' } };
    }
    const update = updateSchema.safeParse(raw);
    if (!update.success)
      return { status: 400, body: { error: 'Webhook body is not a Telegram update.' } };
    if (update.data.message === undefined) return { status: 200, body: { ok: true }, messages: [] };
    const parsed = messageSchema.safeParse(update.data.message);
    if (!parsed.success) return { status: 200, body: { ok: true }, messages: [] };
    const message = parsed.data;
    if (!message.from || message.from.is_bot)
      return { status: 200, body: { ok: true }, messages: [] };
    if (!['private', 'group', 'supergroup'].includes(message.chat.type))
      return { status: 200, body: { ok: true }, messages: [] };
    const botId = options.token?.split(':')[0];
    if (botId && String(message.from.id) === botId)
      return { status: 200, body: { ok: true }, messages: [] };
    const text = (message.text ?? '').trim();
    if (!text || text.startsWith('/')) return { status: 200, body: { ok: true }, messages: [] };
    const senderName =
      [message.from.first_name, message.from.last_name].filter(Boolean).join(' ').trim() ||
      message.from.username;
    const inbound: AutoReplyInbound = {
      channel: 'telegram',
      provider: 'telegram',
      messageId: `telegram:${message.chat.id}:${message.message_id}`,
      threadId: String(message.chat.id),
      senderId: String(message.from.id),
      ...(senderName ? { senderName: senderName.slice(0, 200) } : {}),
      text: text.slice(0, 8000),
      receivedAt: message.date
        ? new Date(message.date * 1000).toISOString()
        : new Date().toISOString(),
      replyToId: `telegram:${message.chat.id}:${message.message_id}`,
      isGroup: message.chat.type !== 'private',
      ...(botId ? { accountId: botId } : {}),
    };
    return { status: 200, body: { ok: true }, messages: [inbound] };
  }

  return {
    channel: 'telegram',
    async status() {
      const missing = [
        ...(options.token && botTokenPattern.test(options.token) ? [] : ['TELEGRAM_BOT_TOKEN']),
        ...(options.secretToken && secretPattern.test(options.secretToken)
          ? []
          : ['TELEGRAM_WEBHOOK_SECRET_TOKEN']),
      ];
      if (missing.length)
        return {
          state: 'needs_auth',
          detail: `Set ${missing.join(' and ')} in .env, then restart NotBot.`,
          selfIds: [],
        };
      const botId = options.token!.split(':')[0]!;
      return {
        state: 'connected',
        detail: 'Telegram webhook is configured on this computer.',
        selfIds: [botId],
      };
    },
    webhook,
    async send(message, reply, signal) {
      if (!options.token || !botTokenPattern.test(options.token))
        throw new Error(
          'Telegram is not connected. Set TELEGRAM_BOT_TOKEN in .env, then restart NotBot.',
        );
      const bounded = AbortSignal.timeout(20_000);
      const response = await request(`${apiBase}/bot${options.token}/sendMessage`, {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: message.threadId, text: reply.text.slice(0, 4000) }),
        signal: signal ? AbortSignal.any([signal, bounded]) : bounded,
        redirect: 'error',
      }).catch((error: unknown) => {
        signal?.throwIfAborted();
        throw new Error(
          `Telegram could not be reached: ${error instanceof Error ? error.message.slice(0, 300) : 'network error'}`,
        );
      });
      const text = await response.text();
      let data: unknown;
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = {};
      }
      const success = z
        .object({ ok: z.literal(true), result: z.object({ message_id: z.number().int() }) })
        .passthrough()
        .safeParse(data);
      if (!response.ok || !success.success) {
        const failure = z
          .object({ description: z.string().max(1000).optional() })
          .passthrough()
          .safeParse(data);
        const reason = failure.success
          ? failure.data.description?.replace(/[\u0000-\u001f]/g, ' ').slice(0, 300)
          : undefined;
        throw new Error(
          `Telegram could not send the reply (HTTP ${response.status})${reason ? `: ${reason}` : '.'}`,
        );
      }
      return { id: String(success.data.result.message_id) };
    },
  };
}
