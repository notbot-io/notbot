import type { Pool } from 'pg';
import { z } from 'zod';
import type { StoredIntegrationAccount, IntegrationAccountStore } from '../ports/integrations.ts';
import type { CredentialKeyStore } from '../ports/key-store.ts';
import { openVaultValue, sealVaultValue } from './vault-crypto.ts';

const accountSchema = z.object({
  accountId: z.string().min(1).max(300),
  service: z.string().regex(/^[a-z][a-z0-9_]{0,79}$/),
  email: z.string().max(320).optional(),
  name: z.string().max(200).optional(),
  accessToken: z.string().max(8192).optional(),
  refreshToken: z.string().max(8192).optional(),
  expiresAt: z.number().int().nonnegative().optional(),
  pending: z
    .object({
      verifier: z.string().min(1).max(200),
      redirectUri: z.string().max(2048),
      state: z.string().min(1).max(200),
    })
    .optional(),
});

export function createLocalAppAccounts(
  pool: Pool,
  options: { ownerId: string; providerId: string; keyStore: CredentialKeyStore },
): IntegrationAccountStore {
  const ownerId = z.string().min(1).max(200).parse(options.ownerId);
  const providerId = z.string().regex(/^[a-z][a-z0-9-]{0,39}$/).parse(options.providerId);
  let ready: Promise<void> | undefined;
  const ensure = () =>
    (ready ??= pool
      .query(
        `CREATE TABLE IF NOT EXISTS local_app_accounts(
          owner_id text NOT NULL,
          provider_id text NOT NULL,
          account_id text NOT NULL,
          ciphertext text NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY(owner_id,provider_id,account_id)
        )`,
      )
      .then(() => {})
      .catch((error) => {
        ready = undefined;
        throw error;
      }));
  const binding = (accountId: string) => [
    'notbot-local-app-account-v1',
    ownerId,
    providerId,
    accountId,
  ];
  async function key() {
    if (!options.keyStore.configured)
      throw new Error('Set up the secure key store before connecting an app locally.');
    return options.keyStore.getKey();
  }
  return {
    async get(accountId) {
      await ensure();
      const row = (
        await pool.query<{ ciphertext: string }>(
          'SELECT ciphertext FROM local_app_accounts WHERE owner_id=$1 AND provider_id=$2 AND account_id=$3',
          [ownerId, providerId, accountId],
        )
      ).rows[0];
      if (!row) return undefined;
      return accountSchema.parse(
        JSON.parse(openVaultValue(await key(), binding(accountId), row.ciphertext)),
      );
    },
    async put(account) {
      await ensure();
      const value = accountSchema.parse(account);
      const ciphertext = sealVaultValue(
        await key(),
        binding(value.accountId),
        JSON.stringify(value),
      );
      await pool.query(
        `INSERT INTO local_app_accounts(owner_id,provider_id,account_id,ciphertext)
         VALUES($1,$2,$3,$4)
         ON CONFLICT(owner_id,provider_id,account_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,updated_at=now()`,
        [ownerId, providerId, value.accountId, ciphertext],
      );
    },
    async delete(accountId) {
      await ensure();
      await pool.query(
        'DELETE FROM local_app_accounts WHERE owner_id=$1 AND provider_id=$2 AND account_id=$3',
        [ownerId, providerId, accountId],
      );
    },
  };
}
