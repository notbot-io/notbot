import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  IntegrationConnectionError,
  IntegrationInboxCursorExpired,
  IntegrationInboxTransientError,
  IntegrationSetupError,
  type IntegrationAccountStore,
  type IntegrationProvider,
  type IntegrationSearch,
  type IntegrationSession,
  type StoredIntegrationAccount,
} from '../../ports/integrations.ts';
import { integrationServices } from '../../shared/integrations.ts';
import { composioActivity } from '../composio/activity.ts';
import { readInboxSnippets, readInboxThreads, readSentEmails } from '../composio/sent-email.ts';
import { gmailExecute, gmailOffers, gmailSearch } from './gmail.ts';
import {
  defaultGoogleRedirectUri,
  gmailOAuthStatus,
  isGoogleRedirectUri,
} from '../../shared/local-gmail.ts';

const gmailScope = 'openid email profile https://www.googleapis.com/auth/gmail.modify';
const gmailApi = 'https://gmail.googleapis.com/gmail/v1/users/me/';
const tokenEndpoint = 'https://oauth2.googleapis.com/token';
const userInfoEndpoint = 'https://openidconnect.googleapis.com/v1/userinfo';

type Fetch = typeof fetch;

const tokenResponse = z.object({
  access_token: z.string().min(1).max(8192),
  expires_in: z.number().int().positive().optional(),
  refresh_token: z.string().min(1).max(8192).optional(),
  scope: z.string().max(2000).optional(),
  token_type: z.string().max(100).optional(),
});
const tokenFailure = z.object({
  error: z.string().max(200).optional(),
  error_description: z.string().max(2000).optional(),
});
const profile = z
  .object({
    sub: z.string().min(1).max(200).optional(),
    email: z.string().max(320).optional(),
    name: z.string().max(200).optional(),
    emailAddress: z.string().max(320).optional(),
  })
  .passthrough();

function unavailable() {
  return Object.assign(new Error('This connected account is unavailable.'), { status: 404 });
}

function signInExpired() {
  return Object.assign(new Error('Gmail sign-in expired. Reconnect Gmail in Apps.'), {
    status: 401,
  });
}

function setupFailure(redirectUri: string) {
  return new IntegrationSetupError(
    `Local Gmail needs your own Google OAuth client. Add NOTBOT_GOOGLE_CLIENT_ID and NOTBOT_GOOGLE_CLIENT_SECRET to .env, add ${redirectUri} as an authorized redirect URI in Google Cloud, then restart NotBot.`,
    400,
  );
}

export function createLocalProvider(options: {
  ownerId: string;
  accounts: IntegrationAccountStore;
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
  request?: Fetch;
}): IntegrationProvider {
  const ownerId = z.string().min(1).max(200).parse(options.ownerId);
  const request = options.request ?? fetch;
  const clientId = options.clientId?.trim() || undefined;
  const clientSecret = options.clientSecret?.trim() || undefined;
  const redirectUri = options.redirectUri?.trim() || defaultGoogleRedirectUri;
  const sessions = new Map<
    string,
    {
      id: string;
      toolkit: string;
      accountIds: string[];
    }
  >();

  function assertOwner(value: string) {
    if (value !== ownerId) throw new Error('This connected account owner is unavailable.');
  }

  function bounded(signal: AbortSignal | undefined, ms = 30_000) {
    const timeout = AbortSignal.timeout(ms);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  }

  async function tokenRequest(fields: URLSearchParams, signal?: AbortSignal, label = 'sign-in') {
    if (!clientId || !clientSecret) throw signInExpired();
    fields.set('client_id', clientId);
    fields.set('client_secret', clientSecret);
    const response = await request(tokenEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: fields.toString(),
      signal: bounded(signal),
      redirect: 'error',
    }).catch((error: unknown) => {
      signal?.throwIfAborted();
      throw Object.assign(
        new Error(
          `Google could not be reached for ${label}: ${error instanceof Error ? error.message.slice(0, 300) : 'network error'}`,
        ),
        { reason: 'unavailable' },
      );
    });
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {}
    if (!response.ok) {
      const failure = tokenFailure.safeParse(parsed);
      const code = failure.success ? failure.data.error : undefined;
      const reason = failure.success ? failure.data.error_description : undefined;
      if (code === 'invalid_grant')
        throw Object.assign(new Error('Gmail sign-in expired. Reconnect Gmail in Apps.'), {
          status: 401,
        });
      const detail = [code, reason]
        .filter((value): value is string => Boolean(value))
        .join(': ')
        .replace(/[\u0000-\u001f]/g, ' ')
        .slice(0, 500);
      throw Object.assign(
        new Error(
          `Google refused the ${label} request (HTTP ${response.status})${detail ? `: ${detail}` : '.'}`,
        ),
        { status: response.status },
      );
    }
    const tokens = tokenResponse.safeParse(parsed);
    if (!tokens.success) throw new Error(`Google returned an invalid ${label} response.`);
    return tokens.data;
  }

  async function refreshAccount(account: StoredIntegrationAccount, signal?: AbortSignal) {
    if (!account.refreshToken) throw signInExpired();
    const tokens = await tokenRequest(
      new URLSearchParams({ grant_type: 'refresh_token', refresh_token: account.refreshToken }),
      signal,
      'refresh',
    );
    const updated: StoredIntegrationAccount = {
      ...account,
      accessToken: tokens.access_token,
      expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
      ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    };
    await options.accounts.put(updated);
    return updated;
  }

  async function accessToken(accountId: string, signal?: AbortSignal, force = false) {
    const account = await options.accounts.get(accountId);
    if (!account || account.pending || account.service !== 'gmail') throw unavailable();
    if (!force && account.accessToken && (account.expiresAt ?? Infinity) > Date.now() + 60_000)
      return { account, token: account.accessToken };
    const refreshed = await refreshAccount(account, signal);
    if (!refreshed.accessToken) throw signInExpired();
    return { account: refreshed, token: refreshed.accessToken };
  }

  function activeService(signal?: AbortSignal) {
    return bounded(signal, 25_000);
  }

  async function googleFetch(
    accountId: string,
    url: URL,
    init: {
      method?: string;
      body?: unknown;
      signal?: AbortSignal;
      label?: string;
      retried?: boolean;
    },
  ): Promise<{ status: number; data: unknown }> {
    const signal = activeService(init.signal);
    const { token } = await accessToken(accountId, signal);
    const body = init.body === undefined ? undefined : JSON.stringify(init.body);
    const response = await request(url, {
      method: init.method ?? 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body !== undefined ? { body } : {}),
      signal,
      redirect: 'error',
    }).catch((error: unknown) => {
      init.signal?.throwIfAborted();
      throw Object.assign(
        new Error(
          `Gmail could not be reached: ${error instanceof Error ? error.message.slice(0, 300) : 'network error'}`,
        ),
        { reason: 'unavailable' },
      );
    });
    if (response.status === 401 && !init.retried) {
      await response.body?.cancel().catch(() => {});
      await accessToken(accountId, signal, true);
      return googleFetch(accountId, url, {
        ...init,
        signal: init.signal,
        retried: true,
        label: init.label,
      });
    }
    const text = await response.text();
    let data: unknown;
    try {
      data = text ? JSON.parse(text) : undefined;
    } catch {
      data = text.slice(0, 4000);
    }
    if (response.status === 401) throw signInExpired();
    return { status: response.status, data };
  }

  const proxyTools = {
    proxyExecute: async (
      input: {
        connectedAccountId?: string;
        endpoint: string;
        method?: string;
        parameters?: Array<{ in: string; name: string; value: string | number }>;
        body?: unknown;
      },
      init?: { signal?: AbortSignal },
    ) => {
      const accountId = z.string().min(1).parse(input.connectedAccountId);
      const url = new URL(input.endpoint);
      for (const parameter of input.parameters ?? [])
        if (parameter.in === 'query')
          url.searchParams.append(parameter.name, String(parameter.value));
      return googleFetch(accountId, url, {
        method: input.method,
        body: input.body,
        signal: init?.signal,
        label: 'request',
      });
    },
  };

  const sentEmailClient = proxyTools as Parameters<typeof readSentEmails>[0];
  const activity = {
    gmail: composioActivity(proxyTools as unknown as Parameters<typeof composioActivity>[0]).gmail,
  };

  function gmailRequest(
    accountId: string,
    path: string,
    options?: {
      method?: 'GET' | 'POST' | 'DELETE';
      query?: Array<[string, string | number]>;
      body?: unknown;
      signal?: AbortSignal;
      label?: string;
    },
  ) {
    const url = new URL(path, gmailApi);
    for (const [name, value] of options?.query ?? []) url.searchParams.append(name, String(value));
    return googleFetch(accountId, url, {
      method: options?.method,
      body: options?.body,
      signal: options?.signal,
      label: options?.label,
    });
  }

  async function authorize(owner: string, service: string, callbackUrl: string) {
    assertOwner(owner);
    if (service !== 'gmail')
      throw new IntegrationSetupError('This app is not available for local connection.', 404);
    const callback = new URL(callbackUrl);
    const state = callback.searchParams.get('state') ?? '';
    if (!/^[A-Za-z0-9_-]{43}$/.test(state) || !/^https?:$/.test(callback.protocol))
      throw new Error('The sign-in callback is invalid.');
    if (!isGoogleRedirectUri(redirectUri))
      throw new IntegrationSetupError(
        `NOTBOT_GOOGLE_REDIRECT_URI is not valid. Use ${defaultGoogleRedirectUri} or another http loopback or HTTPS address that ends with /api/apps/callback.`,
        400,
      );
    if (!clientId || !clientSecret) throw setupFailure(redirectUri);
    const pendingId = `pending_${randomBytes(16).toString('hex')}`;
    const verifier = randomBytes(32).toString('base64url');
    const challenge = createHash('sha256').update(verifier).digest('base64url');
    await options.accounts.put({
      accountId: pendingId,
      service,
      pending: { verifier, redirectUri, state },
    });
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: gmailScope,
      access_type: 'offline',
      prompt: 'consent',
      include_granted_scopes: 'true',
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256',
    }).toString();
    return { accountId: pendingId, url: url.toString() };
  }

  async function parseCallback(
    query: unknown,
    pending?: { accountId: string; verificationSecret?: string | null; service: string },
  ) {
    const params = z
      .object({
        code: z.string().max(4096).optional(),
        state: z.string().max(500).optional(),
        error: z.string().max(200).optional(),
      })
      .passthrough()
      .parse(query);
    const state = params.state ?? '';
    if (!pending?.accountId) return { state, accountId: '', success: false as const };
    const record = await options.accounts.get(pending.accountId);
    if (
      !record?.pending ||
      record.service !== pending.service ||
      record.pending.state !== state ||
      !params.code ||
      params.error
    )
      return {
        state,
        accountId: pending.accountId,
        pendingAccountId: pending.accountId,
        success: false as const,
      };
    const tokens = await tokenRequest(
      new URLSearchParams({
        grant_type: 'authorization_code',
        code: params.code,
        code_verifier: record.pending.verifier,
        redirect_uri: record.pending.redirectUri,
      }),
    );
    const response = await request(userInfoEndpoint, {
      headers: { Authorization: `Bearer ${tokens.access_token}`, Accept: 'application/json' },
      signal: bounded(undefined, 20_000),
      redirect: 'error',
    }).catch((error: unknown) => {
      throw new Error(
        `Google could not be reached to finish Gmail sign-in: ${error instanceof Error ? error.message.slice(0, 300) : 'network error'}`,
      );
    });
    const body: unknown = await response.json().catch(() => undefined);
    if (!response.ok)
      throw new Error(`Google refused the Gmail profile request (HTTP ${response.status}).`);
    const info = profile.parse(body);
    const accountId = info.sub;
    if (!accountId) throw new Error('Google did not return an account ID.');
    await options.accounts.put({
      accountId,
      service: 'gmail',
      ...(info.email ? { email: info.email.trim().toLowerCase() } : {}),
      ...(info.name ? { name: info.name } : {}),
      accessToken: tokens.access_token,
      ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
      expiresAt: tokens.expires_in ? Date.now() + tokens.expires_in * 1000 : undefined,
    });
    await options.accounts.delete(record.accountId);
    return {
      state,
      accountId,
      pendingAccountId: pending.accountId,
      success: true as const,
    };
  }

  async function inspectAccount(id: string, owner: string, inspection?: { verifyOwner?: boolean }) {
    assertOwner(owner);
    const account = await options.accounts.get(id);
    if (!account || account.pending || account.service !== 'gmail') throw unavailable();
    let token: string;
    try {
      token = (await accessToken(id)).token;
    } catch (error) {
      if ((error as { status?: number }).status === 401)
        return {
          active: false,
          service: 'gmail',
          ...(account.name ? { accountName: account.name } : {}),
          ...(account.email ? { accountEmail: account.email } : {}),
          authConfigId: 'local',
        };
      throw error;
    }
    const url = new URL('profile', gmailApi);
    url.searchParams.set('fields', 'emailAddress');
    const response = await request(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      signal: bounded(undefined, 15_000),
      redirect: 'error',
    }).catch((error: unknown) => {
      throw Object.assign(
        new Error(
          `Gmail could not be checked: ${error instanceof Error ? error.message.slice(0, 300) : 'network error'}`,
        ),
        { reason: 'unavailable' },
      );
    });
    await response.body?.cancel().catch(() => {});
    if (response.status !== 200) {
      if ([400, 401, 403, 404].includes(response.status))
        return {
          active: false,
          service: 'gmail',
          ...(account.name ? { accountName: account.name } : {}),
          ...(account.email ? { accountEmail: account.email } : {}),
          authConfigId: 'local',
        };
      throw Object.assign(new Error(`Gmail could not be checked (HTTP ${response.status}).`), {
        status: response.status,
      });
    }
    if (inspection?.verifyOwner !== undefined) {
      const stored = await options.accounts.get(id);
      if (!stored || stored.service !== 'gmail') throw unavailable();
    }
    return {
      active: true,
      service: 'gmail',
      ...(account.name || account.email ? { accountName: account.name ?? account.email } : {}),
      ...(account.email ? { accountEmail: account.email } : {}),
      authConfigId: 'local',
    };
  }

  async function deleteAccount(id: string, owner?: string) {
    if (owner) assertOwner(owner);
    const account = await options.accounts.get(id);
    if (!account) throw unavailable();
    if (account.pending) {
      await options.accounts.delete(id);
      return;
    }
    const token = account.refreshToken ?? account.accessToken;
    if (token) {
      const response = await request('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ token }).toString(),
        signal: bounded(undefined, 8_000),
        redirect: 'error',
      }).catch(() => undefined);
      await response?.body?.cancel().catch(() => {});
    }
    await options.accounts.delete(id);
  }

  function inboxState() {
    const id = z.string().regex(/^[a-zA-Z0-9_-]{1,200}$/);
    const historyId = z.string().regex(/^\d{1,32}$/);
    return z.object({
      accountId: z.string().min(1).max(200),
      historyId,
      pageToken: z.string().min(1).max(2048).optional(),
      pending: z.array(id).max(1000).default([]),
      finalHistoryId: historyId.optional(),
    });
  }

  async function pollInbox(accountId: string, cursor: string | null, signal: AbortSignal) {
    const stateSchema = inboxState();
    const operation = AbortSignal.any([signal, AbortSignal.timeout(25_000)]);
    const get = async (
      path: string,
      parameters: Array<[string, string | number]>,
      allowMissing = false,
    ): Promise<unknown> => {
      const response = await gmailRequest(accountId, path, {
        query: parameters,
        signal: operation,
        label: 'inbox check',
      });
      if (response.status === 404 && allowMissing) return null;
      if (response.status === 404 && path === 'history') throw new IntegrationInboxCursorExpired();
      if (response.status !== 200) {
        if (response.status === 429 || (response.status >= 500 && response.status <= 599))
          throw new IntegrationInboxTransientError(response.status);
        throw new Error('The Gmail inbox could not be checked.');
      }
      if (JSON.stringify(response.data).length > 1_000_000) {
        if (path === 'history') throw new IntegrationInboxCursorExpired();
        throw new Error('The Gmail inbox could not be checked.');
      }
      return response.data;
    };
    try {
      if (cursor === null) {
        const baseline = z
          .object({ historyId: z.string().regex(/^\d{1,32}$/) })
          .parse(await get('profile', [['fields', 'historyId']]));
        return {
          cursor: JSON.stringify(stateSchema.parse({ accountId, historyId: baseline.historyId })),
          hasMore: false,
          messages: [],
        };
      }
      if (cursor.length > 220_000) throw new Error('The Gmail inbox cursor is invalid.');
      const state = stateSchema.parse(JSON.parse(cursor));
      if (state.accountId !== accountId) throw new Error('The Gmail inbox cursor is invalid.');
      if (!state.pending.length) {
        const page = z
          .object({
            historyId: z.string().regex(/^\d{1,32}$/),
            nextPageToken: z.string().min(1).max(2048).optional(),
            history: z
              .array(
                z.object({
                  messagesAdded: z
                    .array(z.object({ message: z.object({ id: z.string() }) }))
                    .optional(),
                }),
              )
              .max(20)
              .optional(),
          })
          .parse(
            await get('history', [
              ['startHistoryId', state.historyId],
              ['historyTypes', 'messageAdded'],
              ['labelId', 'INBOX'],
              ['maxResults', 20],
              ['fields', 'history/messagesAdded/message/id,historyId,nextPageToken'],
              ...(state.pageToken ? [['pageToken', state.pageToken] as [string, string]] : []),
            ]),
          );
        const ids = [
          ...new Set(
            page.history?.flatMap(
              (entry) => entry.messagesAdded?.map(({ message }) => message.id) ?? [],
            ),
          ),
        ];
        if (ids.length > 1000) throw new IntegrationInboxCursorExpired();
        state.pending = ids;
        state.pageToken = page.nextPageToken;
        state.finalHistoryId = page.nextPageToken ? undefined : page.historyId;
      }
      const messages = [];
      const consumed: string[] = [];
      for (const pendingId of state.pending.slice(0, 20)) {
        operation.throwIfAborted();
        const raw = await get(
          `messages/${pendingId}`,
          [
            ['format', 'metadata'],
            ['fields', 'id,threadId,internalDate,labelIds,payload/headers'],
          ],
          true,
        );
        consumed.push(pendingId);
        if (raw === null) continue;
        const message = z
          .object({
            id: z.string(),
            threadId: z.string(),
            internalDate: z.string().regex(/^\d{1,16}$/),
            labelIds: z.array(z.string().max(200)).max(100).default([]),
            payload: z.object({
              headers: z.array(z.object({ name: z.string(), value: z.string() })).default([]),
            }),
          })
          .parse(raw);
        if (message.id !== pendingId) throw new Error('The Gmail inbox cursor is invalid.');
        if (!message.labelIds.includes('INBOX')) continue;
        const header = (name: string) =>
          message.payload.headers
            .find((item) => item.name.toLowerCase() === name)
            ?.value.replace(/[\u0000-\u001f]/g, ' ')
            .slice(0, 1000) ?? '';
        messages.push({
          id: message.id,
          threadId: message.threadId,
          subject: header('subject'),
          sender: header('from'),
          receivedAt: new Date(Number(message.internalDate)).toISOString(),
        });
      }
      const consumedSet = new Set(consumed);
      state.pending = state.pending.filter((id) => !consumedSet.has(id));
      if (!state.pending.length && state.finalHistoryId) {
        state.historyId = state.finalHistoryId;
        delete state.finalHistoryId;
      }
      return {
        cursor: JSON.stringify(state),
        hasMore: Boolean(state.pending.length || state.pageToken),
        messages,
      };
    } catch (error) {
      if (signal.aborted) throw new DOMException('Inbox check was cancelled.', 'AbortError');
      if (error instanceof IntegrationInboxCursorExpired) throw error;
      if (error instanceof IntegrationInboxTransientError) throw error;
      if (error instanceof IntegrationConnectionError) throw error;
      throw error instanceof Error && error.message.startsWith('The Gmail inbox')
        ? error
        : new Error('The Gmail inbox could not be checked.');
    }
  }

  return {
    id: 'local',
    configured: true,
    gmailOAuth: () =>
      gmailOAuthStatus({
        clientId,
        clientSecret,
        redirectUri: options.redirectUri?.trim() || undefined,
      }),
    supportedServices: ['gmail'],
    listServices: async () => [
      {
        slug: 'gmail',
        name: integrationServices.gmail.name,
        description: integrationServices.gmail.description,
      },
    ],
    webhooksConfigured: false,
    supportsSubscriptions: [],
    activity,
    sentEmails: (accountId, signal) => readSentEmails(sentEmailClient, accountId, signal),
    inboxSnippets: (accountId, signal) => readInboxSnippets(sentEmailClient, accountId, signal),
    inboxThreads: (accountId, signal) => readInboxThreads(sentEmailClient, accountId, signal),
    pollInbox,
    authorize,
    parseCallback,
    inspectAccount,
    deleteAccount,
    supportsReconnect: (service) => service === 'gmail',
    async reconnectAccount(owner, service, _accountId, callbackUrl) {
      const attempt = await authorize(owner, service, callbackUrl);
      return { ...attempt, authConfigId: 'local' };
    },
    async createSession(owner, accounts, signal) {
      assertOwner(owner);
      signal?.throwIfAborted();
      const enabled = Object.keys(accounts).filter((service) => service === 'gmail');
      const sessionId = randomUUID();
      const gmailAccounts = (accounts.gmail ?? []) as string | string[];
      const accountIds = Array.isArray(gmailAccounts) ? gmailAccounts : [gmailAccounts];
      sessions.set(sessionId, {
        id: sessionId,
        toolkit: enabled[0] ?? 'gmail',
        accountIds,
      });
      const session: IntegrationSession = {
        id: sessionId,
        authorize: (service, callbackUrl) => authorize(owner, service, callbackUrl),
        async search(query, searchSignal, schemaLimit = 3): Promise<IntegrationSearch> {
          searchSignal?.throwIfAborted();
          if (!enabled.includes('gmail')) return { tools: {}, suggestions: [] };
          void schemaLimit;
          return gmailSearch(query);
        },
        async offers(action, offersSignal) {
          offersSignal?.throwIfAborted();
          return enabled.includes('gmail') && gmailOffers(action);
        },
        async execute(action, args, accountId, executeSignal) {
          executeSignal?.throwIfAborted();
          if (!enabled.includes('gmail')) throw new Error('Gmail is not connected.');
          if (!accountId || (accountIds.length && !accountIds.includes(accountId)))
            throw unavailable();
          const result = await gmailExecute(gmailRequest, accountId, action, args, executeSignal);
          executeSignal?.throwIfAborted();
          return result;
        },
      };
      return session;
    },
    async deleteSession(id) {
      sessions.delete(id);
    },
    async subscribe() {
      throw new Error('Automatic updates are unavailable for this service.');
    },
    async unsubscribe() {
      throw new Error('Automatic updates are unavailable for this service.');
    },
    matchesSubscription() {
      return false;
    },
    async verifyWebhook() {
      throw new Error('The webhook is not configured.');
    },
  };
}
