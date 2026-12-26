import { z } from 'zod';
import { messageText } from '../composio/gmail-message.ts';

export type GmailRequest = (
  accountId: string,
  path: string,
  options?: {
    method?: 'GET' | 'POST' | 'DELETE';
    query?: Array<[string, string | number]>;
    body?: unknown;
    signal?: AbortSignal;
    label?: string;
  },
) => Promise<{ status: number; data: unknown }>;

const actionToolkit = 'gmail';

type Tool = {
  slug: string;
  description: string;
  keywords: string;
  properties: Record<string, unknown>;
  required?: string[];
};

const stringField = (description: string) => ({ type: 'string', description });
const recipientField = {
  description: 'Recipient email address, or a comma-separated list of addresses.',
  oneOf: [{ type: 'string' }, { type: 'array', items: { type: 'string' } }],
};

const tools: Tool[] = [
  {
    slug: 'GMAIL_GET_PROFILE',
    description: 'Read the connected Gmail account address and mailbox totals.',
    keywords: 'profile account email me',
    properties: {},
  },
  {
    slug: 'GMAIL_FETCH_EMAILS',
    description:
      'Search Gmail messages with a Gmail query and return matching message metadata and snippets.',
    keywords: 'search list inbox messages mail find fetch',
    properties: {
      query: stringField('Gmail search query, such as from:name@example.com newer_than:7d.'),
      max_results: {
        type: 'integer',
        minimum: 1,
        maximum: 100,
        description: 'Messages to return.',
      },
      ids_only: { type: 'boolean', description: 'Return only message IDs.' },
    },
  },
  {
    slug: 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID',
    description: 'Read one Gmail message, including its headers and readable text.',
    keywords: 'message read fetch get thread mail',
    properties: {
      message_id: stringField('The Gmail message ID.'),
    },
    required: ['message_id'],
  },
  {
    slug: 'GMAIL_LIST_DRAFTS',
    description: 'List saved Gmail drafts with their message IDs and subjects.',
    keywords: 'drafts list unsent',
    properties: {
      max_results: { type: 'integer', minimum: 1, maximum: 50 },
    },
  },
  {
    slug: 'GMAIL_GET_DRAFT',
    description: 'Read one saved Gmail draft, including recipients, subject and text.',
    keywords: 'draft read get',
    properties: {
      draft_id: stringField('The Gmail draft ID.'),
    },
    required: ['draft_id'],
  },
  {
    slug: 'GMAIL_CREATE_EMAIL_DRAFT',
    description: 'Save a Gmail draft without sending it.',
    keywords: 'draft create save write compose new',
    properties: {
      recipient_email: recipientField,
      subject: stringField('The email subject.'),
      body: stringField('Plain text email body.'),
      thread_id: stringField('Optional Gmail thread ID for a reply.'),
    },
    required: ['recipient_email', 'subject', 'body'],
  },
  {
    slug: 'GMAIL_SEND_EMAIL',
    description: 'Send a Gmail message from the connected account.',
    keywords: 'send email mail message reply',
    properties: {
      recipient_email: recipientField,
      subject: stringField('The email subject.'),
      body: stringField('Plain text email body.'),
      cc: recipientField,
      bcc: recipientField,
      thread_id: stringField('Optional Gmail thread ID for a reply.'),
      in_reply_to: stringField('Optional Gmail message ID this reply answers.'),
    },
    required: ['recipient_email', 'subject', 'body'],
  },
  {
    slug: 'GMAIL_DELETE_DRAFT',
    description: 'Delete one saved Gmail draft.',
    keywords: 'draft delete remove discard',
    properties: {
      draft_id: stringField('The Gmail draft ID.'),
    },
    required: ['draft_id'],
  },
  {
    slug: 'GMAIL_DELETE_MESSAGE',
    description: 'Move one Gmail message to Trash.',
    keywords: 'message delete trash remove',
    properties: {
      message_id: stringField('The Gmail message ID.'),
    },
    required: ['message_id'],
  },
];

const toolMap = new Map(tools.map((tool) => [tool.slug, tool]));

export function gmailOffers(action: string) {
  return toolMap.has(action);
}

function definition(tool: Tool) {
  return {
    tool_slug: tool.slug,
    toolkit: actionToolkit,
    description: tool.description,
    input_schema: {
      type: 'object',
      properties: tool.properties,
      ...(tool.required ? { required: tool.required } : {}),
    },
    hasFullSchema: true,
  };
}

export function gmailSearch(query: string) {
  const tokens = query
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  const exact = tools.filter((tool) => tokens.includes(tool.slug.toLowerCase()));
  const matched = exact.length
    ? exact
    : tools.filter((tool) => {
        const haystack = `${tool.slug} ${tool.description} ${tool.keywords}`.toLowerCase();
        return tokens.some((token) => haystack.includes(token));
      });
  return {
    tools: Object.fromEntries(
      (matched.length ? matched : tools).map((tool) => [tool.slug, definition(tool)]),
    ),
    suggestions: [] as Array<{ useCase: string; primaryToolSlugs: string[] }>,
  };
}

function list(value: unknown, name: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = z.string().max(1000).parse(value);
  if (/[\r\n]/.test(text)) throw new Error(`${name} must stay on one line.`);
  return text;
}

function recipients(value: unknown, name: string, required = false) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${name} is required.`);
    return undefined;
  }
  const raw = Array.isArray(value) ? value : [value];
  const addresses = raw
    .flatMap((entry) => z.string().max(320).parse(entry).split(','))
    .map((entry) => entry.trim())
    .filter(Boolean);
  if (!addresses.length) {
    if (required) throw new Error(`${name} is required.`);
    return undefined;
  }
  for (const address of addresses)
    if (!z.email().max(320).safeParse(address).success)
      throw new Error(`${name} contains an invalid email address.`);
  return addresses;
}

function text(value: unknown, name: string, required = true) {
  if (value === undefined || value === null || value === '') {
    if (required) throw new Error(`${name} is required.`);
    return '';
  }
  return z.string().max(200_000).parse(value);
}

function id(value: unknown, name: string) {
  const parsed = z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,200}$/)
    .safeParse(value);
  if (!parsed.success) throw new Error(`${name} is invalid.`);
  return parsed.data;
}

function rawMessage(input: {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
  inReplyTo?: string;
}) {
  const lines = [
    `To: ${input.to.join(', ')}`,
    ...(input.cc ? [`Cc: ${input.cc.join(', ')}`] : []),
    ...(input.bcc ? [`Bcc: ${input.bcc.join(', ')}`] : []),
    `Subject: ${input.subject}`,
    ...(input.inReplyTo
      ? [`In-Reply-To: ${input.inReplyTo}`, `References: ${input.inReplyTo}`]
      : []),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Buffer.from(input.body, 'utf8')
      .toString('base64')
      .replace(/.{1,76}/g, '$&\r\n'),
    '',
  ];
  return Buffer.from(lines.join('\r\n'), 'utf8').toString('base64url');
}

const header = (payload: unknown, name: string) => {
  const headers = z
    .object({
      headers: z
        .array(z.object({ name: z.string(), value: z.string() }))
        .max(500)
        .default([]),
    })
    .safeParse((payload as { payload?: unknown } | undefined)?.payload);
  if (!headers.success) return '';
  return headers.data.headers.find((entry) => entry.name.toLowerCase() === name)?.value ?? '';
};
const cleanHeader = (value: string) => value.replace(/[\u0000-\u001f]/g, ' ').slice(0, 1000);

const gmailMessage = z.object({
  id: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/),
  threadId: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/),
  labelIds: z.array(z.string()).max(100).optional(),
  snippet: z.string().max(10_000).optional(),
  internalDate: z
    .string()
    .regex(/^\d{1,16}$/)
    .optional(),
  payload: z
    .object({ headers: z.array(z.object({ name: z.string(), value: z.string() })).optional() })
    .passthrough()
    .optional(),
});

function readable(message: z.infer<typeof gmailMessage>) {
  const textValue = messageText(message.payload) ?? '';
  return {
    id: message.id,
    threadId: message.threadId,
    ...(message.labelIds ? { labelIds: message.labelIds } : {}),
    ...(message.snippet ? { snippet: message.snippet } : {}),
    ...(message.internalDate ? { date: new Date(Number(message.internalDate)).toISOString() } : {}),
    subject: cleanHeader(header(message, 'subject')),
    from: cleanHeader(header(message, 'from')),
    to: cleanHeader(header(message, 'to')),
    ...(header(message, 'date') ? { headerDate: cleanHeader(header(message, 'date')) } : {}),
    ...(textValue ? { text: textValue.slice(0, 100_000) } : {}),
  };
}

async function requireOk(
  operation: Promise<{ status: number; data: unknown }>,
  label: string,
  allow: number[] = [],
) {
  const response = await operation;
  if (response.status >= 200 && response.status < 300) return response;
  if (allow.includes(response.status)) return response;
  const failure = z
    .object({
      error: z.object({ message: z.string().max(2000).optional() }).optional(),
    })
    .safeParse(response.data);
  const reason = failure.success
    ? failure.data.error?.message?.replace(/[\u0000-\u001f]/g, ' ').slice(0, 500)
    : undefined;
  throw Object.assign(
    new Error(
      `Gmail could not complete ${label} (HTTP ${response.status})${reason ? `: ${reason}` : '.'}`,
    ),
    { status: response.status },
  );
}

export async function gmailExecute(
  request: GmailRequest,
  accountId: string,
  action: string,
  args: Record<string, unknown>,
  signal?: AbortSignal,
) {
  if (!toolMap.has(action)) throw new Error(`Gmail does not offer ${action}.`);
  const call = (path: string, options?: Parameters<GmailRequest>[2]) =>
    request(accountId, path, { ...options, signal });
  const value = (name: string) => args[name];
  const emailProfile = async () => {
    const profile = await requireOk(call('profile'), action);
    return z
      .object({
        emailAddress: z.string().max(320),
        messagesTotal: z.number().int().nonnegative().optional(),
        threadsTotal: z.number().int().nonnegative().optional(),
        historyId: z.string().optional(),
      })
      .passthrough()
      .parse(profile.data);
  };
  const message = async (idValue: string, format: 'full' | 'metadata' = 'full') => {
    const response = await requireOk(
      call(`messages/${idValue}`, {
        query: [
          ['format', format],
          ...(format === 'metadata'
            ? ([
                ['metadataHeaders', 'From'],
                ['metadataHeaders', 'To'],
                ['metadataHeaders', 'Subject'],
                ['metadataHeaders', 'Date'],
              ] as Array<[string, string]>)
            : []),
        ],
        label: action,
      }),
      action,
    );
    return readable(gmailMessage.parse(response.data));
  };
  if (action === 'GMAIL_GET_PROFILE') return emailProfile();
  if (action === 'GMAIL_FETCH_EMAILS') {
    const query = typeof value('query') === 'string' ? (value('query') as string) : undefined;
    const limit = z.coerce
      .number()
      .int()
      .min(1)
      .max(100)
      .catch(20)
      .parse(value('max_results') ?? 20);
    const listResponse = await requireOk(
      call('messages', {
        query: [
          ...(query ? [['q', query] as [string, string]] : []),
          ['maxResults', limit],
          ['fields', 'messages/id,nextPageToken,resultSizeEstimate'],
        ],
        label: action,
      }),
      action,
    );
    const listed = z
      .object({
        messages: z
          .array(z.object({ id: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/) }))
          .max(100)
          .default([]),
        nextPageToken: z.string().optional(),
        resultSizeEstimate: z.number().int().optional(),
      })
      .parse(listResponse.data);
    if (value('ids_only') === true)
      return {
        messages: listed.messages.map(({ id: messageId }) => ({ id: messageId })),
        ...(listed.nextPageToken ? { nextPageToken: listed.nextPageToken } : {}),
        ...(listed.resultSizeEstimate !== undefined
          ? { resultSizeEstimate: listed.resultSizeEstimate }
          : {}),
      };
    const messages = [];
    for (const { id: messageId } of listed.messages) {
      signal?.throwIfAborted();
      messages.push(await message(messageId, 'metadata'));
    }
    return {
      messages,
      ...(listed.nextPageToken ? { nextPageToken: listed.nextPageToken } : {}),
      ...(listed.resultSizeEstimate !== undefined
        ? { resultSizeEstimate: listed.resultSizeEstimate }
        : {}),
    };
  }
  if (action === 'GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID') {
    return message(id(value('message_id') ?? value('id'), 'message_id'));
  }
  if (action === 'GMAIL_LIST_DRAFTS') {
    const limit = z.coerce
      .number()
      .int()
      .min(1)
      .max(50)
      .catch(20)
      .parse(value('max_results') ?? 20);
    const listResponse = await requireOk(
      call('drafts', { query: [['maxResults', limit]], label: action }),
      action,
    );
    const listed = z
      .object({
        drafts: z
          .array(
            z.object({
              id: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/),
              message: z.object({ id: z.string(), threadId: z.string() }).optional(),
            }),
          )
          .max(50)
          .default([]),
      })
      .parse(listResponse.data);
    return {
      drafts: await Promise.all(
        listed.drafts.map(async (draft) => {
          const detail = await requireOk(
            call(`drafts/${draft.id}`, { query: [['format', 'metadata']], label: action }),
            action,
          );
          const parsed = z
            .object({ id: z.string(), message: gmailMessage.optional() })
            .parse(detail.data);
          return {
            draft_id: parsed.id,
            ...(parsed.message ? readable(parsed.message) : {}),
          };
        }),
      ),
    };
  }
  if (action === 'GMAIL_GET_DRAFT') {
    const draftId = id(value('draft_id') ?? value('id'), 'draft_id');
    const detail = await requireOk(
      call(`drafts/${draftId}`, { query: [['format', 'full']], label: action }),
      action,
    );
    const parsed = z
      .object({ id: z.string(), message: gmailMessage.optional() })
      .parse(detail.data);
    const messageValue = parsed.message ? readable(parsed.message) : {};
    return {
      draft_id: parsed.id,
      ...messageValue,
      to: recipientsForOutput(header(parsed.message, 'to')),
      recipient_email: header(parsed.message, 'to'),
      subject: cleanHeader(header(parsed.message, 'subject')),
      body: messageText(parsed.message?.payload) ?? '',
    };
  }
  if (action === 'GMAIL_CREATE_EMAIL_DRAFT' || action === 'GMAIL_SEND_EMAIL') {
    const to = recipients(value('recipient_email') ?? value('to'), 'recipient_email', true)!;
    const cc = recipients(value('cc'), 'cc');
    const bcc = recipients(value('bcc'), 'bcc');
    const subject = list(value('subject'), 'subject') ?? '';
    const body = text(value('body'), 'body');
    const threadId =
      value('thread_id') === undefined ? undefined : id(value('thread_id'), 'thread_id');
    const inReplyTo =
      value('in_reply_to') === undefined ? undefined : id(value('in_reply_to'), 'in_reply_to');
    const raw = rawMessage({ to, cc, bcc, subject, body, inReplyTo });
    if (action === 'GMAIL_SEND_EMAIL') {
      const sent = await requireOk(
        call('messages/send', {
          method: 'POST',
          body: { raw, ...(threadId ? { threadId } : {}) },
          label: action,
        }),
        action,
      );
      const result = z
        .object({
          id: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/),
          threadId: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/),
          labelIds: z.array(z.string()).optional(),
        })
        .parse(sent.data);
      return {
        message_id: result.id,
        thread_id: result.threadId,
        ...(result.labelIds ? { labelIds: result.labelIds } : {}),
        recipient_email: to.join(', '),
        subject,
      };
    }
    const draft = await requireOk(
      call('drafts', {
        method: 'POST',
        body: { message: { raw, ...(threadId ? { threadId } : {}) } },
        label: action,
      }),
      action,
    );
    const created = z
      .object({
        id: z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/),
        message: z.object({ id: z.string(), threadId: z.string() }).optional(),
      })
      .parse(draft.data);
    return {
      draft_id: created.id,
      message_id: created.message?.id,
      thread_id: created.message?.threadId ?? threadId,
      recipient_email: to.join(', '),
      subject,
    };
  }
  if (action === 'GMAIL_DELETE_DRAFT') {
    const draftId = id(value('draft_id'), 'draft_id');
    await requireOk(call(`drafts/${draftId}`, { method: 'DELETE', label: action }), action, [404]);
    return { deleted: true, draft_id: draftId };
  }
  if (action === 'GMAIL_DELETE_MESSAGE') {
    const messageId = id(value('message_id'), 'message_id');
    const trashed = await requireOk(
      call(`messages/${messageId}/trash`, { method: 'POST', label: action }),
      action,
      [404],
    );
    return { trashed: trashed.status !== 404, message_id: messageId };
  }
  throw new Error(`Gmail does not offer ${action}.`);
}

function recipientsForOutput(value: string) {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function gmailAddress(value: string) {
  const match = /<([^<>]+)>/.exec(value);
  return (match?.[1] ?? value).trim().toLowerCase();
}
