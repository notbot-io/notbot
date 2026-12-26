import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  gmailSetupSnippet,
  type GmailImapStatus,
  type GmailOAuthConfigResponse,
  type GmailOAuthConfigStatus,
} from '../../shared/local-gmail';
import { AlertCircle, Check, Copy } from '../ui/icons';
import { api, errorMessage } from '../lib/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Field,
  Input,
  Loading,
  Notice,
} from '../ui/ui';
import './app-connection-dialog.css';
import './gmail-setup-dialog.css';

const stateLabel = { ok: 'Ready', missing: 'Missing', invalid: 'Check value' } as const;

function CheckRow({
  label,
  state,
  detail,
}: {
  label: string;
  state: 'ok' | 'missing' | 'invalid';
  detail: string;
}) {
  return (
    <li className="gmail-setup-check" data-state={state}>
      <span className="gmail-setup-check-icon" aria-hidden="true">
        {state === 'ok' ? <Check size={15} /> : <AlertCircle size={15} />}
      </span>
      <span className="gmail-setup-check-body">
        <span className="gmail-setup-check-label">
          {label}
          <span className="gmail-setup-check-state">{stateLabel[state]}</span>
        </span>
        <span className="gmail-setup-check-detail">{detail}</span>
      </span>
    </li>
  );
}

function OAuthChecklist({ oauth }: { oauth: GmailOAuthConfigStatus }) {
  const clientIdDetail =
    oauth.clientId === 'ok'
      ? 'Found in NOTBOT_GOOGLE_CLIENT_ID.'
      : oauth.clientId === 'missing'
        ? 'Add NOTBOT_GOOGLE_CLIENT_ID to .env.'
        : 'Copy the full client ID from Google Cloud (it ends with .apps.googleusercontent.com).';
  const clientSecretDetail =
    oauth.clientSecret === 'ok'
      ? 'Found in NOTBOT_GOOGLE_CLIENT_SECRET.'
      : oauth.clientSecret === 'missing'
        ? 'Add NOTBOT_GOOGLE_CLIENT_SECRET to .env.'
        : 'Copy the client secret again from Google Cloud.';
  const redirectDetail =
    oauth.redirectUri === 'ok'
      ? `${oauth.redirectUriValue} (${oauth.redirectUriFromEnv ? 'from .env' : 'default'})`
      : 'Set NOTBOT_GOOGLE_REDIRECT_URI to an address that ends with /api/apps/callback.';
  return (
    <ul className="gmail-setup-checks">
      <CheckRow label="Client ID" state={oauth.clientId} detail={clientIdDetail} />
      <CheckRow label="Client Secret" state={oauth.clientSecret} detail={clientSecretDetail} />
      <CheckRow label="Redirect URI" state={oauth.redirectUri} detail={redirectDetail} />
    </ul>
  );
}

export function GmailSetupDialog({ onClose }: { onClose(): void }) {
  const [config, setConfig] = useState<GmailOAuthConfigResponse | null>(null);
  const [imap, setImap] = useState<GmailImapStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const [imapOpen, setImapOpen] = useState(false);
  const [imapEmail, setImapEmail] = useState('');
  const [imapPassword, setImapPassword] = useState('');
  const [imapBusy, setImapBusy] = useState(false);
  const [imapError, setImapError] = useState('');
  const [imapNotice, setImapNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextConfig, nextImap] = await Promise.all([
        api<GmailOAuthConfigResponse>('/api/apps/gmail/config', { cache: 'no-store' }),
        api<GmailImapStatus>('/api/apps/gmail/imap', { cache: 'no-store' }).catch(() => null),
      ]);
      setConfig(nextConfig);
      setImap(nextImap);
      setImapEmail((current) => current || nextImap?.email || '');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function testConfig() {
    if (checking) return;
    setChecking(true);
    setError('');
    setChecked(false);
    try {
      const next = await api<GmailOAuthConfigResponse>('/api/apps/gmail/config/test', {
        method: 'POST',
        body: '{}',
        cache: 'no-store',
      });
      setConfig(next);
      setChecked(true);
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setChecking(false);
    }
  }

  async function copySnippet() {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(gmailSetupSnippet);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopyError('Automatic copy is blocked in this browser. Select the lines and copy them.');
    }
  }

  async function saveImap(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (imapBusy) return;
    setImapBusy(true);
    setImapError('');
    setImapNotice('');
    try {
      const saved = await api<GmailImapStatus>('/api/apps/gmail/imap', {
        method: 'PUT',
        body: JSON.stringify({ email: imapEmail.trim(), appPassword: imapPassword.trim() }),
      });
      setImap(saved);
      setImapPassword('');
      setImapOpen(false);
      setImapNotice('IMAP login verified and saved on this computer.');
    } catch (cause) {
      setImapError(errorMessage(cause));
    } finally {
      setImapBusy(false);
    }
  }

  async function removeImap() {
    if (imapBusy) return;
    setImapBusy(true);
    setImapError('');
    setImapNotice('');
    try {
      const removed = await api<GmailImapStatus>('/api/apps/gmail/imap', { method: 'DELETE' });
      setImap(removed);
      setImapNotice('IMAP fallback removed.');
    } catch (cause) {
      setImapError(errorMessage(cause));
    } finally {
      setImapBusy(false);
    }
  }

  const oauth = config?.oauth;

  return (
    <Dialog open onOpenChange={(open) => !open && !imapBusy && onClose()}>
      <DialogContent className="connector-dialog gmail-setup-dialog">
        <div className="connector-dialog-heading">
          <span className="connector-dialog-logo">
            <img src="/logos/gmail.svg" alt="" width={34} height={34} />
          </span>
          <DialogTitle>Local Gmail setup</DialogTitle>
          <DialogDescription>
            Gmail signs in directly from this computer with your own Google OAuth client. NotBot
            never sends your mail or tokens to a relay service.
          </DialogDescription>
        </div>
        {error && (
          <Notice>
            {error}{' '}
            <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
              Retry
            </Button>
          </Notice>
        )}
        {loading && !config ? (
          <Loading label="Checking Gmail configuration…" />
        ) : config && !config.local ? (
          <Notice kind="info">
            Local Gmail OAuth is not active because a hosted connection service is configured.
          </Notice>
        ) : oauth ? (
          <>
            <section className="gmail-setup-section" aria-labelledby="gmail-setup-config-title">
              <div className="gmail-setup-section-head">
                <h3 id="gmail-setup-config-title">Configuration check</h3>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={checking || loading}
                  onClick={() => void testConfig()}
                >
                  {checking ? 'Testing…' : 'Test / Validate Config'}
                </Button>
              </div>
              <OAuthChecklist oauth={oauth} />
              {checked && (
                <Notice kind={oauth.configured ? 'success' : undefined}>
                  {oauth.configured
                    ? 'Configuration is ready. Restart NotBot after changing .env, then select Connect on Gmail again.'
                    : `Configuration is not ready. ${oauth.issues[0] ?? 'Check the items above.'}`}
                </Notice>
              )}
            </section>

            <section className="gmail-setup-section" aria-labelledby="gmail-setup-env-title">
              <div className="gmail-setup-section-head">
                <h3 id="gmail-setup-env-title">Add these lines to .env</h3>
                <Button variant="outline" size="sm" onClick={() => void copySnippet()}>
                  {copied ? (
                    <Check size={15} aria-hidden="true" />
                  ) : (
                    <Copy size={15} aria-hidden="true" />
                  )}
                  {copied ? 'Copied' : 'Copy .env lines'}
                </Button>
              </div>
              <pre className="gmail-setup-snippet">
                <code>{gmailSetupSnippet}</code>
              </pre>
              {copyError && <p className="gmail-setup-hint">{copyError}</p>}
              <p className="gmail-setup-hint">
                Replace the example values with your own client ID and client secret. Restart NotBot
                after you save .env.
              </p>
            </section>

            <section className="gmail-setup-section" aria-labelledby="gmail-setup-steps-title">
              <h3 id="gmail-setup-steps-title">Google Cloud Console steps</h3>
              <ol className="gmail-setup-steps">
                <li>
                  Open the{' '}
                  <a
                    href="https://console.cloud.google.com/apis/library/gmail.googleapis.com"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Google Cloud Console
                  </a>{' '}
                  and enable the <strong>Gmail API</strong> for your project.
                </li>
                <li>
                  Configure the <strong>OAuth consent screen</strong> (External is fine for a
                  personal install). Add your Gmail address as a test user while the app is in
                  testing.
                </li>
                <li>
                  Open{' '}
                  <a
                    href="https://console.cloud.google.com/apis/credentials"
                    target="_blank"
                    rel="noreferrer"
                  >
                    Credentials
                  </a>
                  , select <strong>Create credentials</strong>, then{' '}
                  <strong>OAuth client ID</strong> and <strong>Web application</strong>.
                </li>
                <li>
                  Under <strong>Authorized redirect URIs</strong>, add{' '}
                  <code>{oauth.redirectUriValue}</code>. If you open NotBot on{' '}
                  <code>http://127.0.0.1:3000</code>, also add{' '}
                  <code>http://127.0.0.1:3000/api/apps/callback</code> and set{' '}
                  <code>NOTBOT_GOOGLE_REDIRECT_URI</code> to the address you use.
                </li>
                <li>
                  Copy the client ID and client secret into .env, restart NotBot, then select{' '}
                  <strong>Test / Validate Config</strong> again.
                </li>
              </ol>
            </section>

            <section
              className="gmail-setup-section gmail-setup-imap"
              aria-labelledby="gmail-setup-imap-title"
            >
              <h3 id="gmail-setup-imap-title">Local IMAP / app-password fallback</h3>
              <p className="gmail-setup-hint">
                Optional and separate from OAuth. Choose this only if you cannot use a Google OAuth
                client. NotBot verifies the IMAP login and stores the app password encrypted on this
                computer. It does not create a Gmail API connection or enable Gmail actions.
              </p>
              {imap?.configured && (
                <div className="gmail-setup-imap-saved">
                  <Notice kind="info">
                    IMAP fallback saved for {imap.email}. App password encrypted locally.
                  </Notice>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={imapBusy}
                    onClick={() => void removeImap()}
                  >
                    Remove IMAP fallback
                  </Button>
                </div>
              )}
              {imapNotice && <p className="gmail-setup-hint">{imapNotice}</p>}
              {imapError && <Notice>{imapError}</Notice>}
              {!imapOpen ? (
                <Button variant="outline" size="sm" onClick={() => setImapOpen(true)}>
                  {imap?.configured ? 'Replace IMAP fallback' : 'Use IMAP fallback instead'}
                </Button>
              ) : (
                <form
                  className="connector-form gmail-setup-imap-form"
                  onSubmit={(event) => void saveImap(event)}
                >
                  <p className="gmail-setup-hint">
                    Create a 16-character app password in your Google Account security settings. Use
                    it here instead of your normal Google password.
                  </p>
                  <Field label="Gmail address">
                    <Input
                      type="email"
                      required
                      autoComplete="off"
                      value={imapEmail}
                      onChange={(event) => setImapEmail(event.target.value)}
                    />
                  </Field>
                  <Field
                    label="Google app password"
                    hint="Stored encrypted on this computer. Never sent to chat."
                  >
                    <Input
                      type="password"
                      required
                      autoComplete="off"
                      spellCheck={false}
                      value={imapPassword}
                      onChange={(event) => setImapPassword(event.target.value)}
                    />
                  </Field>
                  <div className="connector-dialog-actions">
                    <Button
                      type="button"
                      variant="ghost"
                      disabled={imapBusy}
                      onClick={() => {
                        setImapOpen(false);
                        setImapError('');
                      }}
                    >
                      Cancel
                    </Button>
                    <Button type="submit" disabled={imapBusy}>
                      {imapBusy ? 'Checking IMAP login…' : 'Verify IMAP login and save'}
                    </Button>
                  </div>
                </form>
              )}
            </section>
          </>
        ) : null}
        <div className="connector-dialog-actions">
          <Button type="button" variant="outline" disabled={imapBusy} onClick={onClose}>
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
