import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import {
  connectorDefinition,
  connectorDefinitions,
  localConnectorProviders,
  type ConnectorListResponse,
  type ConnectorSummary,
  type LocalConnectorProvider,
  type SocialConnectorProvider,
} from '../shared/connectors.ts';
import type { ChannelSetupSummary } from '../shared/contracts.ts';
import type { CredentialKeyStore } from '../ports/key-store.ts';
import { openVaultValue, sealVaultValue } from './vault-crypto.ts';

class ConnectorError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}

const connectorProvider = z.enum(localConnectorProviders);

const localConnectorInput = z
  .object({
    accountId: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .regex(/^[A-Za-z0-9_.-]+$/, 'Use letters, numbers, dots, dashes or underscores.'),
    accountName: z.string().trim().max(200).optional(),
    accessToken: z.string().trim().max(4096).optional(),
    appSecret: z.string().trim().max(4096).optional(),
    verifyToken: z
      .string()
      .trim()
      .max(256)
      .regex(/^[A-Za-z0-9_-]{16,256}$/, 'Use 16 to 256 letters, numbers, dashes or underscores.')
      .optional()
      .or(z.literal('')),
    webhookUrl: z
      .string()
      .trim()
      .max(2048)
      .refine(
        (value) => value === '' || /^https:\/\/\S+$/i.test(value),
        'Use a public HTTPS address.',
      )
      .optional(),
  })
  .strict();

type StoredSecret = {
  accessToken: string;
  appSecret?: string;
  verifyToken?: string;
};

type StoredSummary = {
  accountId: string;
  accountName?: string;
  webhookUrl?: string;
  updatedAt: string;
};

type StoredRow = {
  provider: LocalConnectorProvider;
  ciphertext: string;
  summary: StoredSummary;
};

const binding = (ownerId: string, provider: LocalConnectorProvider) => [
  'notbot-local-connector-v1',
  ownerId,
  provider,
];

async function initialize(pool: Pool) {
  await pool.query(
    `CREATE TABLE IF NOT EXISTS local_connectors(
      owner_id text NOT NULL,
      provider text NOT NULL,
      ciphertext text NOT NULL,
      summary jsonb NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(owner_id,provider)
    )`,
  );
}

function localConnectorSummary(row: StoredRow): ConnectorSummary {
  const definition = connectorDefinition(row.provider);
  const detail = row.summary.webhookUrl
    ? 'Local credentials and callback are saved. Message delivery needs a public HTTPS webhook bridge.'
    : 'Local credentials are saved. Message delivery needs a public HTTPS webhook bridge.';
  return {
    provider: row.provider,
    name: definition.name,
    description: definition.description,
    setupKind: 'local',
    state: 'connected',
    connected: true,
    accountId: row.summary.accountId,
    accountName: row.summary.accountName || row.summary.accountId,
    detail,
    ...(row.summary.webhookUrl ? { webhookUrl: row.summary.webhookUrl } : {}),
    transport: 'needs_bridge',
    localOnly: true,
  };
}

function channelConnectorSummary(
  provider: 'whatsapp' | 'telegram' | 'messenger',
  setup: ChannelSetupSummary | undefined,
): ConnectorSummary {
  const definition = connectorDefinition(provider);
  if (!setup) {
    return {
      provider,
      name: definition.name,
      description: definition.description,
      setupKind: 'channel',
      state: 'not_connected',
      connected: false,
      detail: 'Connect this channel on this computer.',
      transport: 'available',
      localOnly: true,
    };
  }
  if (provider === 'telegram') {
    const ready =
      setup.enabled &&
      Boolean(setup.allowedUserId) &&
      setup.webhookStatus !== 'registration_pending';
    const connected = ready;
    return {
      provider,
      name: definition.name,
      description: definition.description,
      setupKind: 'channel',
      state: connected ? 'connected' : setup.enabled ? 'needs_setup' : 'not_connected',
      connected,
      ...(setup.accountHandle ? { accountHandle: setup.accountHandle } : {}),
      detail: connected
        ? `Bot ${setup.accountHandle ?? ''} is linked to your Telegram account.`.replace('  ', ' ')
        : setup.enabled
          ? setup.webhookStatus === 'registration_pending'
            ? 'Your bot token is saved. Retry the connection to finish delivery.'
            : 'Your bot token is saved. Link your Telegram account to finish setup.'
          : 'Connect your own bot token in three steps.',
      ...(setup.webhookUrl ? { webhookUrl: setup.webhookUrl } : {}),
      transport: 'available',
      localOnly: true,
    };
  }
  const connected =
    setup.enabled &&
    (setup.mode === 'linked'
      ? setup.connectionState === 'connected'
      : setup.mode === 'webhook' && setup.webhookStatus !== 'registration_pending');
  const messenger = provider === 'messenger';
  return {
    provider,
    name: definition.name,
    description: definition.description,
    setupKind: 'channel',
    state: connected ? 'connected' : setup.enabled ? 'needs_setup' : 'not_connected',
    connected,
    ...(setup.accountName ? { accountName: setup.accountName } : {}),
    ...(setup.accountHandle ? { accountHandle: setup.accountHandle } : {}),
    detail: connected
      ? messenger
        ? 'Facebook Messenger settings are saved.'
        : setup.mode === 'linked'
          ? `Linked${setup.accountHandle ? ` as ${setup.accountHandle}` : ''}. Keep NotBot running to receive messages.`
          : 'WhatsApp Cloud API settings are saved.'
      : setup.enabled
        ? messenger
          ? 'Finish the callback in Meta and subscribe to messages.'
          : setup.mode === 'linked'
            ? setup.connectionState === 'awaiting_scan'
              ? 'Scan the QR code with WhatsApp to finish linking.'
              : 'Your WhatsApp link needs attention. Open setup to reconnect.'
            : 'Finish the callback in Meta and subscribe to messages.'
        : messenger
          ? 'Connect your own Facebook Page in Channels.'
          : 'Link your WhatsApp account with a QR code.',
    ...(setup.webhookUrl ? { webhookUrl: setup.webhookUrl } : {}),
    transport: 'available',
    localOnly: true,
  };
}

export function createLocalConnectors(
  pool: Pool,
  options: {
    ownerId: string;
    keyStore: CredentialKeyStore;
    channelStatus?: () => Promise<ChannelSetupSummary[]>;
  },
) {
  const ownerId = z.string().min(1).max(200).parse(options.ownerId);
  let ready: Promise<void> | undefined;
  const ensure = () =>
    (ready ??= initialize(pool).catch((error) => {
      ready = undefined;
      throw error;
    }));

  async function rows() {
    await ensure();
    return (
      await pool.query<StoredRow>(
        'SELECT provider, ciphertext, summary FROM local_connectors WHERE owner_id=$1 ORDER BY provider',
        [ownerId],
      )
    ).rows;
  }

  async function encryptionKey() {
    if (!options.keyStore.configured)
      throw new ConnectorError(
        'Set up the secure key store before you save connector settings.',
        503,
      );
    try {
      return await options.keyStore.getKey();
    } catch (error) {
      throw new ConnectorError(
        `The secure key store could not provide a key: ${error instanceof Error ? error.message : 'Unknown error.'}`,
        503,
      );
    }
  }

  async function list(): Promise<ConnectorListResponse> {
    const stored = new Map((await rows()).map((row) => [row.provider, row]));
    let channels: ChannelSetupSummary[] = [];
    if (options.channelStatus) {
      try {
        channels = await options.channelStatus();
      } catch {
        channels = [];
      }
    }
    const channelError = options.channelStatus ? undefined : 'Channels are not available.';
    return {
      connectors: connectorDefinitions.map((definition) => {
        if (definition.setupKind === 'local') {
          const row = stored.get(definition.provider as LocalConnectorProvider);
          return row
            ? localConnectorSummary(row)
            : {
                provider: definition.provider,
                name: definition.name,
                description: definition.description,
                setupKind: 'local',
                state: 'not_connected',
                connected: false,
                detail: 'Add a local token and callback to connect this account.',
                transport: 'needs_bridge',
                localOnly: true,
              };
        }
        const channel = definition.provider as 'whatsapp' | 'telegram' | 'messenger';
        if (channelError) {
          return {
            provider: channel,
            name: definition.name,
            description: definition.description,
            setupKind: 'channel',
            state: 'unavailable',
            connected: false,
            detail: channelError,
            transport: 'available',
            localOnly: true,
          };
        }
        return channelConnectorSummary(
          channel,
          channels.find((entry) => entry.provider === channel),
        );
      }),
    };
  }

  async function save(provider: LocalConnectorProvider, raw: unknown) {
    const input = localConnectorInput.parse(raw ?? {});
    if (input.webhookUrl && !/^https:\/\/\S+$/i.test(input.webhookUrl))
      throw new ConnectorError('The callback must be a public HTTPS address.', 400);
    await ensure();
    const existing = (
      await pool.query<StoredRow>(
        'SELECT provider, ciphertext, summary FROM local_connectors WHERE owner_id=$1 AND provider=$2',
        [ownerId, provider],
      )
    ).rows[0];
    const key = await encryptionKey();
    let secrets: Partial<StoredSecret> = existing
      ? (JSON.parse(
          openVaultValue(key, binding(ownerId, provider), existing.ciphertext),
        ) as StoredSecret)
      : {};
    if (input.accessToken) secrets.accessToken = input.accessToken;
    else if (input.accessToken === '') delete secrets.accessToken;
    if (input.appSecret) secrets.appSecret = input.appSecret;
    else if (input.appSecret === '') delete secrets.appSecret;
    if (input.verifyToken) secrets.verifyToken = input.verifyToken;
    else if (input.verifyToken === '') delete secrets.verifyToken;
    if (!secrets.accessToken)
      throw new ConnectorError('Add an access token before saving this connector.', 400);
    if (input.webhookUrl && !secrets.verifyToken)
      throw new ConnectorError(
        'Add a webhook verification token when you save a callback URL.',
        400,
      );
    const summary: StoredSummary = {
      accountId: input.accountId,
      ...(input.accountName ? { accountName: input.accountName } : {}),
      ...(input.webhookUrl ? { webhookUrl: input.webhookUrl } : {}),
      updatedAt: new Date().toISOString(),
    };
    const ciphertext = sealVaultValue(
      key,
      binding(ownerId, provider),
      JSON.stringify({ ...secrets, accessToken: secrets.accessToken! }),
    );
    await pool.query(
      `INSERT INTO local_connectors(owner_id,provider,ciphertext,summary)
       VALUES($1,$2,$3,$4)
       ON CONFLICT(owner_id,provider) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,summary=EXCLUDED.summary,updated_at=now()`,
      [ownerId, provider, ciphertext, JSON.stringify(summary)],
    );
    return { ok: true, connector: localConnectorSummary({ provider, ciphertext, summary }) };
  }

  async function remove(provider: LocalConnectorProvider) {
    await ensure();
    await pool.query('DELETE FROM local_connectors WHERE owner_id=$1 AND provider=$2', [
      ownerId,
      provider,
    ]);
    return {
      ok: true,
      connector: (await list()).connectors.find((entry) => entry.provider === provider)!,
    };
  }

  function registerRoutes(app: FastifyInstance) {
    app.register(async (scope) => {
      scope.setErrorHandler((error, _request, reply) => {
        if (error instanceof ConnectorError)
          return reply.code(error.statusCode).send({ error: error.message });
        if (error instanceof z.ZodError) {
          const issue = error.issues[0];
          const field = issue?.path.filter((part) => typeof part === 'string').join('.');
          return reply.code(400).send({
            error: `Check the connector fields: ${field ? `${field}: ` : ''}${issue?.message ?? 'Invalid value.'}`,
          });
        }
        reply.code(503).send({
          error: `The connector settings could not be loaded: ${error instanceof Error ? error.message : 'Unknown error.'}`,
        });
      });
      scope.get('/api/connectors', async (_request, reply) => {
        reply.header('Cache-Control', 'no-store');
        return list();
      });
      scope.put<{ Params: { provider: string } }>(
        '/api/connectors/:provider',
        { bodyLimit: 16_384 },
        async (request, reply) => {
          reply.header('Cache-Control', 'no-store');
          const provider = connectorProvider.parse(request.params.provider);
          const result = await save(provider, request.body);
          return reply.header('Cache-Control', 'no-store').send(result);
        },
      );
      scope.delete<{ Params: { provider: string } }>(
        '/api/connectors/:provider',
        async (request, reply) => {
          reply.header('Cache-Control', 'no-store');
          const provider = connectorProvider.parse(request.params.provider);
          return remove(provider);
        },
      );
    });
  }

  return { registerRoutes, list, save, remove };
}

export type LocalConnectorService = ReturnType<typeof createLocalConnectors>;
export type { SocialConnectorProvider };
