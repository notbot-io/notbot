import assert from 'node:assert/strict';
import test from 'node:test';
import {
  IntegrationSetupError,
  type IntegrationAccountStore,
  type StoredIntegrationAccount,
} from '../src/ports/integrations.ts';
import { createLocalProvider } from '../src/providers/local/integrations.ts';

function memoryStore() {
  const records = new Map<string, StoredIntegrationAccount>();
  const store: IntegrationAccountStore = {
    get: async (id) => structuredClone(records.get(id)),
    put: async (account) => {
      records.set(account.accountId, structuredClone(account));
    },
    delete: async (id) => {
      records.delete(id);
    },
  };
  return { store, records };
}

test('local Gmail sign-in stays on this server and sends with local tokens', async () => {
  const { store, records } = memoryStore();
  const owner = 'owner-local';
  const requests: string[] = [];
  let refreshed = 0;
  let revoked = '';
  let sentRaw = '';
  const googleFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname}`);
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token') {
      const body = new URLSearchParams(await request.text());
      if (body.get('grant_type') === 'refresh_token') {
        refreshed++;
        return Response.json({ access_token: 'access-refreshed', expires_in: 3600 });
      }
      assert.equal(body.get('client_id'), 'client-id');
      assert.equal(body.get('client_secret'), 'client-secret');
      assert.equal(body.get('code'), 'auth-code');
      assert.ok(body.get('code_verifier'));
      return Response.json({
        access_token: 'access-1',
        refresh_token: 'refresh-1',
        expires_in: 3600,
      });
    }
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/revoke') {
      revoked = new URLSearchParams(await request.text()).get('token') ?? '';
      return Response.json({});
    }
    if (url.origin === 'https://openidconnect.googleapis.com') {
      assert.equal(request.headers.get('authorization'), 'Bearer access-1');
      return Response.json({ sub: 'google-sub-1', email: 'Person@Example.test', name: 'Person' });
    }
    assert.equal(url.origin, 'https://gmail.googleapis.com');
    if (url.pathname === '/gmail/v1/users/me/profile') {
      if (request.headers.get('authorization') !== 'Bearer access-1') {
        if (refreshed > 0 && request.headers.get('authorization') === 'Bearer access-refreshed')
          return Response.json({ emailAddress: 'person@example.test' });
        return Response.json({ error: { message: 'expired' } }, { status: 401 });
      }
      return Response.json({ emailAddress: 'person@example.test' });
    }
    if (url.pathname === '/gmail/v1/users/me/messages/send') {
      assert.equal(request.headers.get('authorization'), 'Bearer access-1');
      const body = (await request.json()) as { raw: string };
      sentRaw = Buffer.from(body.raw, 'base64url').toString('utf8');
      return Response.json({ id: 'msg-1', threadId: 'thread-1' });
    }
    throw new Error(`Unexpected request ${request.method} ${request.url}`);
  };
  const accounts = store;
  const provider = createLocalProvider({ ownerId: owner, accounts, request: googleFetch });
  const state = 'a'.repeat(43);
  await assert.rejects(
    provider.authorize!(owner, 'gmail', `http://localhost:4310/api/apps/callback?state=${state}`),
    (error: unknown) =>
      error instanceof IntegrationSetupError && /NOTBOT_GOOGLE_CLIENT_ID/.test(error.message),
  );
  const configured = createLocalProvider({
    ownerId: owner,
    accounts,
    request: googleFetch,
    clientId: 'client-id',
    clientSecret: 'client-secret',
    redirectUri: 'http://localhost:4310/api/apps/callback',
  });
  assert.equal(configured.gmailOAuth?.().configured, true);
  const defaulted = createLocalProvider({
    ownerId: owner,
    accounts,
    request: googleFetch,
    clientId: 'client-id',
    clientSecret: 'client-secret',
  });
  const defaultStart = await defaulted.authorize!(
    owner,
    'gmail',
    `http://127.0.0.1:3000/api/apps/callback?state=${'c'.repeat(43)}`,
  );
  assert.equal(
    new URL(defaultStart.url).searchParams.get('redirect_uri'),
    'http://localhost:3000/api/apps/callback',
  );
  const started = await configured.authorize!(
    owner,
    'gmail',
    `http://localhost:4310/api/apps/callback?state=${state}`,
  );
  const authUrl = new URL(started.url);
  assert.equal(authUrl.origin, 'https://accounts.google.com');
  assert.equal(authUrl.searchParams.get('redirect_uri'), 'http://localhost:4310/api/apps/callback');
  assert.equal(authUrl.searchParams.get('state'), state);
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authUrl.searchParams.get('code_challenge') ?? '', /^[A-Za-z0-9_-]{43}$/);
  assert.deepEqual(
    await configured.parseCallback(
      { state: 'b'.repeat(43), code: 'auth-code' },
      { accountId: started.accountId, service: 'gmail' },
    ),
    {
      state: 'b'.repeat(43),
      accountId: started.accountId,
      pendingAccountId: started.accountId,
      success: false,
    },
  );
  assert.equal(records.get(started.accountId)?.pending?.state, state);
  const completed = await configured.parseCallback(
    { state, code: 'auth-code' },
    { accountId: started.accountId, service: 'gmail' },
  );
  assert.deepEqual(completed, {
    state,
    accountId: 'google-sub-1',
    pendingAccountId: started.accountId,
    success: true,
  });
  assert.equal(records.has(started.accountId), false);
  assert.equal(records.get('google-sub-1')?.email, 'person@example.test');
  assert.equal(records.get('google-sub-1')?.refreshToken, 'refresh-1');
  const inspected = await configured.inspectAccount('google-sub-1', owner, { verifyOwner: true });
  assert.equal(inspected.active, true);
  assert.equal(inspected.accountEmail, 'person@example.test');
  const session = await configured.createSession(owner, { gmail: 'google-sub-1' });
  const search = await session.search('send email');
  assert.ok((search.tools as Record<string, unknown>).GMAIL_SEND_EMAIL);
  assert.equal(await session.offers?.('GMAIL_GET_PROFILE'), true);
  const sent = await session.execute(
    'GMAIL_SEND_EMAIL',
    {
      recipient_email: 'friend@example.test',
      subject: 'Hello',
      body: 'Local mail',
    },
    'google-sub-1',
  );
  assert.equal((sent as { message_id: string }).message_id, 'msg-1');
  assert.match(sentRaw, /^To: friend@example\.test\r\nSubject: Hello/m);
  assert.match(sentRaw, /TG9jYWwgbWFpbA==/);
  const account = records.get('google-sub-1')!;
  records.set(account.accountId, { ...account, expiresAt: Date.now() - 1000 });
  assert.equal((await configured.inspectAccount('google-sub-1', owner)).active, true);
  assert.equal(refreshed, 1);
  assert.equal(records.get('google-sub-1')?.accessToken, 'access-refreshed');
  await configured.deleteAccount('google-sub-1', owner);
  assert.equal(revoked, 'refresh-1');
  assert.equal(records.has('google-sub-1'), false);
  await assert.rejects(configured.inspectAccount('google-sub-1', owner));
  await assert.rejects(configured.inspectAccount('google-sub-1', 'other-owner'));
  assert.ok(requests.every((entry) => !entry.includes('composio')));
});
