export const defaultGoogleRedirectUri = 'http://localhost:3000/api/apps/callback';

export const gmailSetupSnippet = [
  'NOTBOT_GOOGLE_CLIENT_ID=your-client-id.apps.googleusercontent.com',
  'NOTBOT_GOOGLE_CLIENT_SECRET=your-client-secret',
  `NOTBOT_GOOGLE_REDIRECT_URI=${defaultGoogleRedirectUri}`,
].join('\n');

export type GmailConfigItemState = 'ok' | 'missing' | 'invalid';

export interface GmailOAuthConfigStatus {
  configured: boolean;
  clientId: GmailConfigItemState;
  clientSecret: GmailConfigItemState;
  redirectUri: GmailConfigItemState;
  redirectUriValue: string;
  redirectUriFromEnv: boolean;
  issues: string[];
}

export interface GmailOAuthConfigResponse {
  local: boolean;
  oauth?: GmailOAuthConfigStatus;
  checkedAt: string;
}

export interface GmailImapStatus {
  configured: boolean;
  email?: string;
  verifiedAt?: string;
  detail?: string;
}

const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);

export function isGoogleRedirectUri(value: string) {
  try {
    const url = new URL(value);
    if (!/^https?:$/.test(url.protocol) || url.username || url.password) return false;
    if (url.search || url.hash) return false;
    if (url.pathname !== '/api/apps/callback') return false;
    if (url.protocol === 'http:' && !loopbackHosts.has(url.hostname)) return false;
    return true;
  } catch {
    return false;
  }
}

export function googleRedirectUri(value?: string) {
  const trimmed = value?.trim();
  return trimmed && isGoogleRedirectUri(trimmed) ? trimmed : undefined;
}

function clientIdState(value?: string): GmailConfigItemState {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return 'missing';
  return /^[A-Za-z0-9._-]{8,300}$/.test(trimmed) && /\.apps\.googleusercontent\.com$/i.test(trimmed)
    ? 'ok'
    : 'invalid';
}

function clientSecretState(value?: string): GmailConfigItemState {
  const trimmed = value?.trim() ?? '';
  if (!trimmed) return 'missing';
  return trimmed.length >= 8 && !/\s/.test(trimmed) ? 'ok' : 'invalid';
}

export function gmailOAuthStatus(input: {
  clientId?: string;
  clientSecret?: string;
  redirectUri?: string;
}): GmailOAuthConfigStatus {
  const clientId = clientIdState(input.clientId);
  const clientSecret = clientSecretState(input.clientSecret);
  const configuredRedirect = input.redirectUri?.trim();
  const redirectUriValue = configuredRedirect || defaultGoogleRedirectUri;
  const redirectUri: GmailConfigItemState =
    !configuredRedirect || isGoogleRedirectUri(configuredRedirect)
      ? 'ok'
      : configuredRedirect
        ? 'invalid'
        : 'missing';
  const issues: string[] = [];
  if (clientId === 'missing') issues.push('Client ID is missing. Set NOTBOT_GOOGLE_CLIENT_ID.');
  if (clientId === 'invalid')
    issues.push('Client ID does not look like a Google OAuth web client ID.');
  if (clientSecret === 'missing')
    issues.push('Client Secret is missing. Set NOTBOT_GOOGLE_CLIENT_SECRET.');
  if (clientSecret === 'invalid')
    issues.push('Client Secret has an unexpected format. Copy it again from Google Cloud.');
  if (redirectUri === 'invalid')
    issues.push(
      'NOTBOT_GOOGLE_REDIRECT_URI must be an http loopback address or an HTTPS address that ends with /api/apps/callback and has no query or fragment.',
    );
  return {
    configured: clientId !== 'missing' && clientSecret !== 'missing' && redirectUri === 'ok',
    clientId,
    clientSecret,
    redirectUri,
    redirectUriValue,
    redirectUriFromEnv: Boolean(configuredRedirect),
    issues,
  };
}
