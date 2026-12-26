import { connect as tlsConnect } from 'node:tls';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { GmailImapStatus } from '../shared/local-gmail.ts';
import type { CredentialKeyStore } from '../ports/key-store.ts';
import { openVaultValue, sealVaultValue } from './vault-crypto.ts';

const imapHost = 'imap.gmail.com';
const imapPort = 993;
const imapTimeoutMs = 15_000;

const imapInput = z
  .object({
    email: z.string().trim().email('Use your full Gmail address.').max(320),
    appPassword: z
      .string()
      .trim()
      .min(8, 'Use the 16-character Google app password.')
      .max(200)
      .regex(/^[A-Za-z0-9 -]+$/, 'Use the 16-character Google app password without symbols.'),
  })
  .strict();

type StoredSecret = {
  email: string;
  appPassword: string;
};

type StoredSummary = {
  email: string;
  verifiedAt: string;
};

type StoredRow = {
  ciphertext: string;
  summary: StoredSummary;
};

class ImapFallbackError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}

function quoteImap(value: string) {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function verifyImapLogin(email: string, appPassword: string) {
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let stage = 0;
    let buffer = '';
    const socket = tlsConnect({
      host: imapHost,
      port: imapPort,
      servername: imapHost,
      rejectUnauthorized: true,
      timeout: imapTimeoutMs,
    });
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };
    const fail = (line: string) => {
      const status = line.split(' ')[1]?.toUpperCase();
      if (stage === 1)
        finish(
          new ImapFallbackError(
            status === 'NO' || status === 'BAD'
              ? 'Gmail refused the IMAP login. Check the Gmail address and the app password.'
              : 'Gmail did not accept the IMAP login.',
            401,
          ),
        );
      else if (stage === 2)
        finish(new ImapFallbackError('Gmail refused to open the mailbox with IMAP.', 502));
      else finish(new ImapFallbackError('Gmail ended the IMAP connection.', 502));
    };
    const handle = (line: string) => {
      if (stage === 0) {
        if (/^\* OK\b/i.test(line)) {
          stage = 1;
          socket.write(`a1 LOGIN ${quoteImap(email)} ${quoteImap(appPassword)}\r\n`);
        } else if (/^\* BYE\b/i.test(line)) fail(line);
        return;
      }
      if (stage === 1 && line.startsWith('a1 ')) {
        if (/^a1 OK\b/i.test(line)) {
          stage = 2;
          socket.write('a2 EXAMINE INBOX\r\n');
        } else fail(line);
        return;
      }
      if (stage === 2 && line.startsWith('a2 ')) {
        if (/^a2 OK\b/i.test(line)) {
          socket.write('a3 LOGOUT\r\n');
          finish();
        } else fail(line);
        return;
      }
      if (/^\* BYE\b/i.test(line)) fail(line);
    };
    socket.setTimeout(imapTimeoutMs, () =>
      finish(new ImapFallbackError('Gmail IMAP did not answer in time. Try again.', 504)),
    );
    socket.on('error', (error) =>
      finish(
        new ImapFallbackError(
          `Gmail IMAP could not be reached: ${error.message.slice(0, 200)}`,
          502,
        ),
      ),
    );
    socket.on('close', () => {
      if (!settled)
        finish(
          new ImapFallbackError('Gmail IMAP closed the connection before the login finished.', 502),
        );
    });
    socket.on('data', (chunk) => {
      if (settled) return;
      buffer += chunk.toString('utf8');
      if (buffer.length > 100_000) {
        finish(new ImapFallbackError('Gmail IMAP sent an unexpected response.', 502));
        return;
      }
      let index = buffer.indexOf('\r\n');
      while (index >= 0 && !settled) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        handle(line);
        index = buffer.indexOf('\r\n');
      }
    });
  });
}

export function createLocalGmailImap(
  pool: Pool,
  options: { ownerId: string; keyStore: CredentialKeyStore },
) {
  const ownerId = z.string().min(1).max(200).parse(options.ownerId);
  const binding = ['notbot-local-gmail-imap-v1', ownerId] as const;
  let ready: Promise<void> | undefined;
  async function ensure() {
    ready ??= pool
      .query(
        `CREATE TABLE IF NOT EXISTS local_gmail_imap(
          owner_id text PRIMARY KEY,
          ciphertext text NOT NULL,
          summary jsonb NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        )`,
      )
      .then(() => {})
      .catch((error) => {
        ready = undefined;
        throw error;
      });
    await ready;
  }
  async function key() {
    if (!options.keyStore.configured)
      throw new ImapFallbackError(
        'Set up the secure key store before you save an IMAP fallback.',
        503,
      );
    return options.keyStore.getKey();
  }
  async function status(): Promise<GmailImapStatus> {
    await ensure();
    const row = (
      await pool.query<StoredRow>(
        'SELECT ciphertext,summary FROM local_gmail_imap WHERE owner_id=$1',
        [ownerId],
      )
    ).rows[0];
    if (!row) return { configured: false };
    return {
      configured: true,
      email: row.summary.email,
      verifiedAt: row.summary.verifiedAt,
      detail:
        'IMAP login is verified and the app password is encrypted on this computer. This fallback is separate from Gmail sign-in.',
    };
  }
  async function save(body: unknown) {
    const input = imapInput.parse(body);
    await verifyImapLogin(input.email, input.appPassword);
    const secret: StoredSecret = { email: input.email, appPassword: input.appPassword };
    const summary: StoredSummary = { email: input.email, verifiedAt: new Date().toISOString() };
    const ciphertext = sealVaultValue(await key(), binding, JSON.stringify(secret));
    await ensure();
    await pool.query(
      `INSERT INTO local_gmail_imap(owner_id,ciphertext,summary,updated_at)
       VALUES($1,$2,$3,now())
       ON CONFLICT(owner_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,summary=EXCLUDED.summary,updated_at=now()`,
      [ownerId, ciphertext, JSON.stringify(summary)],
    );
    return status();
  }
  async function remove() {
    await ensure();
    await pool.query('DELETE FROM local_gmail_imap WHERE owner_id=$1', [ownerId]);
    return { configured: false } satisfies GmailImapStatus;
  }
  async function read(): Promise<StoredSecret | undefined> {
    await ensure();
    const row = (
      await pool.query<StoredRow>(
        'SELECT ciphertext,summary FROM local_gmail_imap WHERE owner_id=$1',
        [ownerId],
      )
    ).rows[0];
    if (!row) return undefined;
    return z
      .object({ email: z.string(), appPassword: z.string() })
      .parse(JSON.parse(openVaultValue(await key(), binding, row.ciphertext)));
  }
  function registerRoutes(app: FastifyInstance) {
    app.register(async (scope) => {
      scope.get('/api/apps/gmail/imap', async (_request, reply) => {
        reply.header('Cache-Control', 'no-store');
        return status();
      });
      scope.put('/api/apps/gmail/imap', { bodyLimit: 8_192 }, async (request, reply) => {
        reply.header('Cache-Control', 'no-store');
        try {
          return await save(request.body);
        } catch (error) {
          if (error instanceof z.ZodError) {
            return reply
              .code(400)
              .send({ error: error.issues[0]?.message ?? 'Check the IMAP fields.' });
          }
          if (error instanceof ImapFallbackError)
            return reply.code(error.statusCode).send({ error: error.message });
          return reply.code(503).send({ error: 'The IMAP fallback could not be saved.' });
        }
      });
      scope.delete('/api/apps/gmail/imap', async (_request, reply) => {
        reply.header('Cache-Control', 'no-store');
        return remove();
      });
    });
  }
  return { registerRoutes, status, save, remove, read };
}

export type LocalGmailImap = ReturnType<typeof createLocalGmailImap>;
