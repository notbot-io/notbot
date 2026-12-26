import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type {
  ConnectorListResponse,
  ConnectorSummary,
  LocalConnectorProvider,
  SocialConnectorProvider,
} from '../../shared/connectors';
import type { ChannelProvider } from '../../shared/contracts';
import { api, errorMessage } from '../lib/api';
import { channelSetupBody } from '../lib/secondary-pages';
import { useChannelSettings } from '../hooks/use-channel-settings';
import { ServiceLogo } from './service-logo';
import { TelegramSetup } from './telegram-setup';
import { WhatsAppSetup } from './whatsapp-setup';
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
import './connectors.css';

export function useConnectorList() {
  const [data, setData] = useState<ConnectorListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const active = useRef(true);
  const load = useCallback(async () => {
    try {
      const next = await api<ConnectorListResponse>('/api/connectors', { cache: 'no-store' });
      if (!active.current) return;
      setData(next);
      setError('');
    } catch (cause) {
      if (active.current) setError(errorMessage(cause));
    } finally {
      if (active.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    active.current = true;
    void load();
    const focus = () => void load();
    const visibility = () => {
      if (document.visibilityState === 'visible') void load();
    };
    window.addEventListener('focus', focus);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      active.current = false;
      window.removeEventListener('focus', focus);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [load]);
  return {
    connectors: data?.connectors ?? [],
    loading: loading && !data,
    error,
    reload: load,
  };
}

export function ConnectorBadge({ connector }: { connector: ConnectorSummary }) {
  const label =
    connector.state === 'connected'
      ? connector.setupKind === 'local'
        ? 'Saved locally'
        : 'Connected'
      : connector.state === 'needs_setup'
        ? 'Setup needed'
        : connector.state === 'unavailable'
          ? 'Unavailable'
          : 'Not connected';
  return (
    <span className="connector-chip" data-state={connector.state}>
      {label}
    </span>
  );
}

export function ConnectorLogo({
  provider,
  size = 24,
}: {
  provider: SocialConnectorProvider;
  size?: number;
}) {
  return <ServiceLogo slug={provider} size={size} />;
}

function LocalConnectorDialog({
  provider,
  name,
  connector,
  onClose,
  onChanged,
  onNotice,
}: {
  provider: LocalConnectorProvider;
  name: string;
  connector?: ConnectorSummary;
  onClose(): void;
  onChanged(): void;
  onNotice(message: string): void;
}) {
  const [accountId, setAccountId] = useState(connector?.accountId ?? '');
  const [accountName, setAccountName] = useState(connector?.accountName ?? '');
  const [accessToken, setAccessToken] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [verifyToken, setVerifyToken] = useState('');
  const [webhookUrl, setWebhookUrl] = useState(connector?.webhookUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const connected = Boolean(connector?.connected);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const body = {
        accountId: accountId.trim(),
        ...(accountName.trim() ? { accountName: accountName.trim() } : {}),
        ...(accessToken.trim() ? { accessToken: accessToken.trim() } : {}),
        ...(appSecret.trim() ? { appSecret: appSecret.trim() } : {}),
        ...(verifyToken.trim() ? { verifyToken: verifyToken.trim() } : {}),
        webhookUrl: webhookUrl.trim(),
      };
      await api(`/api/connectors/${provider}`, {
        method: 'PUT',
        body: JSON.stringify(body),
      });
      onNotice(`${name} settings saved locally.`);
      onChanged();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await api(`/api/connectors/${provider}`, { method: 'DELETE' });
      onNotice(`${name} disconnected on this computer.`);
      onChanged();
      onClose();
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="connector-dialog">
        <div className="connector-dialog-heading">
          <span className="connector-dialog-logo">
            <ConnectorLogo provider={provider} size={34} />
          </span>
          <DialogTitle>{connected ? `Manage ${name}` : `Connect ${name}`}</DialogTitle>
          <DialogDescription>
            Save {name} credentials in encrypted local state on this computer. Automated message
            delivery needs a public HTTPS webhook bridge and Meta app approval.
          </DialogDescription>
        </div>
        {error && <Notice>{error}</Notice>}
        {connected && connector?.detail && (
          <Notice kind="info">
            {connector.accountName ?? name}. {connector.detail}
          </Notice>
        )}
        <form className="connector-form" onSubmit={(event) => void submit(event)}>
          <Field
            label={provider === 'facebook' ? 'Facebook Page ID' : 'Instagram account ID'}
            hint="Use the numeric ID from Meta. It stays on this computer."
          >
            <Input
              required
              autoFocus
              autoComplete="off"
              spellCheck={false}
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
            />
          </Field>
          <Field label="Account name" hint="Optional label for this connector.">
            <Input
              autoComplete="off"
              value={accountName}
              onChange={(event) => setAccountName(event.target.value)}
            />
          </Field>
          <Field
            label="Access token"
            hint={
              connected
                ? 'Leave blank to keep the saved token.'
                : 'A Page or Instagram access token stays encrypted and never enters chat.'
            }
          >
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              required={!connected}
              placeholder={connected ? 'Saved token kept' : undefined}
              value={accessToken}
              onChange={(event) => setAccessToken(event.target.value)}
            />
          </Field>
          <Field label="App secret" hint="Optional. Stored encrypted for webhook signature checks.">
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={appSecret}
              onChange={(event) => setAppSecret(event.target.value)}
            />
          </Field>
          <Field
            label="Webhook verification token"
            hint="Optional. Use 16 to 256 letters, numbers, dashes or underscores."
          >
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={verifyToken}
              onChange={(event) => setVerifyToken(event.target.value)}
            />
          </Field>
          <Field
            label="Public callback URL"
            hint="Optional. Use a public HTTPS address that forwards to this computer."
          >
            <Input
              type="url"
              inputMode="url"
              placeholder="https://your-domain.example/api/connectors/webhook"
              value={webhookUrl}
              onChange={(event) => setWebhookUrl(event.target.value)}
            />
          </Field>
          <div className="connector-dialog-actions">
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            {connected && (
              <Button
                type="button"
                variant="ghost"
                disabled={busy}
                onClick={() => void disconnect()}
              >
                Disconnect
              </Button>
            )}
            <Button type="submit" disabled={busy}>
              {busy ? 'Saving…' : connected ? 'Save changes' : 'Save connector'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function ChannelConnectorDialog({
  provider,
  name,
  description,
  manage,
  onClose,
  onChanged,
  onNotice,
}: {
  provider: ChannelProvider | 'outlook';
  name: string;
  description: string;
  manage?: boolean;
  onClose(): void;
  onChanged(): void;
  onNotice(message: string): void;
}) {
  const {
    data,
    settings,
    error,
    setError,
    loadError,
    loading,
    busy,
    pairingUrl,
    load,
    save,
    pairingLink,
    remove,
  } = useChannelSettings({
    watchTelegram: provider === 'telegram',
    watchWhatsApp: provider === 'whatsapp',
  });
  const [fields, setFields] = useState<Record<string, string>>({});
  const setup = settings?.channels.find((item) => item.provider === provider);
  const live = data?.channels.find((item) => item.provider === provider);
  const change = () => onChanged();

  async function disconnect() {
    const failure = await remove(provider as import('../../shared/contracts').ChannelProvider);
    if (failure === '') {
      onNotice(`${name} disconnected on this computer.`);
      onChanged();
      onClose();
    }
  }

  async function verifyTelegram(event: FormEvent) {
    event.preventDefault();
    if (busy || !settings?.ready) return;
    const result = await save('telegram', channelSetupBody('telegram', fields, false));
    if (result.ok) {
      setFields({});
      onChanged();
    }
  }

  async function newTelegramLink() {
    if (busy || !settings?.ready) return;
    const url = await pairingLink('telegram');
    if (url) onChanged();
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="connector-dialog connector-channel-dialog">
        <div className="connector-dialog-heading">
          <span className="connector-dialog-logo">
            <ConnectorLogo provider={provider} size={34} />
          </span>
          <DialogTitle>
            {manage ? 'Manage' : 'Connect'} {name}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </div>
        {loadError && (
          <Notice>
            {loadError}{' '}
            <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load()}>
              Retry
            </Button>
          </Notice>
        )}
        {error && <Notice>{error}</Notice>}
        {live?.error && live.error !== error && <Notice>{live.error}</Notice>}
        {!settings && loading ? (
          <Loading label="Checking channel settings…" />
        ) : settings ? (
          !settings.ready && provider === 'whatsapp' ? (
            <Notice kind="info">
              Set up NotBot&apos;s secure key store before you connect WhatsApp.{' '}
              <Button variant="ghost" size="sm" onClick={() => void load()}>
                Retry
              </Button>
            </Notice>
          ) : null
        ) : null}
        {settings && provider === 'telegram' && (
          <>
            {setup?.enabled && (
              <p className="connector-dialog-status">
                {setup.allowedUserId
                  ? `Linked${setup.accountHandle ? ` to ${setup.accountHandle}` : ''}.`
                  : `Bot ${setup.accountHandle ?? ''} saved. Finish linking your account below.`}
              </p>
            )}
            <TelegramSetup
              setup={setup}
              pairingUrl={pairingUrl}
              fields={fields}
              busy={busy}
              error={error || loadError}
              unavailable={!settings.ready}
              onField={(field, value) => setFields((current) => ({ ...current, [field]: value }))}
              onVerify={(event) => void verifyTelegram(event)}
              onNewLink={() => void newTelegramLink()}
            />
            <div className="connector-dialog-actions">
              {setup?.enabled && !setup.managed && (
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void disconnect()}
                >
                  Disconnect
                </Button>
              )}
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                Close
              </Button>
            </div>
          </>
        )}
        {settings && provider === 'messenger' && (
          <>
            {setup?.enabled && !setup.managed && (
              <p className="connector-dialog-status">
                {setup.accountName ?? 'Facebook Page'}
                {setup.accountHandle ? ` (${setup.accountHandle})` : ''} is saved.
              </p>
            )}
            <form
              className="connector-form"
              onSubmit={async (event) => {
                event.preventDefault();
                if (busy || !settings.ready) return;
                const result = await save(
                  'messenger',
                  channelSetupBody('messenger', fields, false),
                );
                if (result.ok) {
                  setFields({});
                  onChanged();
                }
              }}
            >
              <p>
                Add the public HTTPS callback{' '}
                <code>https://your-domain.example/api/webhooks/messenger</code> to your Meta app and
                subscribe the Page to the <code>messages</code> webhook field.
              </p>
              <Field label="Facebook Page ID">
                <Input
                  inputMode="numeric"
                  pattern="[0-9]+"
                  required
                  autoComplete="off"
                  value={fields.pageId ?? ''}
                  onChange={(event) =>
                    setFields((current) => ({ ...current, pageId: event.target.value }))
                  }
                />
              </Field>
              <Field label="Your Messenger sender ID">
                <Input
                  inputMode="numeric"
                  pattern="[0-9]{6,32}"
                  required
                  autoComplete="off"
                  value={fields.allowedPsid ?? ''}
                  onChange={(event) =>
                    setFields((current) => ({ ...current, allowedPsid: event.target.value }))
                  }
                />
              </Field>
              <Field label="Page access token">
                <Input
                  type="password"
                  autoComplete="off"
                  required
                  value={fields.accessToken ?? ''}
                  onChange={(event) =>
                    setFields((current) => ({ ...current, accessToken: event.target.value }))
                  }
                />
              </Field>
              <Field label="Meta app secret">
                <Input
                  type="password"
                  autoComplete="off"
                  required
                  value={fields.appSecret ?? ''}
                  onChange={(event) =>
                    setFields((current) => ({ ...current, appSecret: event.target.value }))
                  }
                />
              </Field>
              <Field label="Webhook verification token">
                <Input
                  type="password"
                  autoComplete="off"
                  required
                  minLength={16}
                  maxLength={256}
                  pattern="[A-Za-z0-9_-]{16,256}"
                  value={fields.verifyToken ?? ''}
                  onChange={(event) =>
                    setFields((current) => ({ ...current, verifyToken: event.target.value }))
                  }
                />
              </Field>
              <Field label="Public HTTPS callback">
                <Input
                  type="url"
                  pattern="https://.*"
                  placeholder="https://your-domain.example/api/webhooks/messenger"
                  value={fields.webhookUrl ?? ''}
                  onChange={(event) =>
                    setFields((current) => ({ ...current, webhookUrl: event.target.value }))
                  }
                />
              </Field>
              <div className="connector-dialog-actions">
                {setup?.enabled && !setup.managed && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => void disconnect()}
                  >
                    Disconnect
                  </Button>
                )}
                <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                  Close
                </Button>
                <Button type="submit" disabled={busy || !settings.ready}>
                  {busy ? 'Saving…' : 'Verify and save'}
                </Button>
              </div>
            </form>
          </>
        )}
        {settings && provider === 'whatsapp' && (
          <>
            <WhatsAppSetup
              setup={setup}
              busy={busy}
              ready={settings.ready}
              error={error || loadError}
              onSave={async (input) => {
                const result = await save('whatsapp', input);
                if (result.ok) onChanged();
                return result.ok;
              }}
              onRefresh={async () => {
                await load();
                onChanged();
              }}
              onDone={() => {
                onChanged();
                onClose();
              }}
              onDisconnect={
                setup?.enabled && !setup.managed
                  ? () => {
                      setError('');
                      void disconnect();
                    }
                  : undefined
              }
              onPhone={async () => {
                const url = await pairingLink('whatsapp');
                if (url) onChanged();
                return url;
              }}
              lastMessageAt={live?.lastMessageAt}
            />
            <div className="connector-dialog-actions">
              <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
                Close
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ConnectorDialog({
  provider,
  connector,
  onClose,
  onChanged,
  onNotice,
}: {
  provider: SocialConnectorProvider;
  connector?: ConnectorSummary;
  onClose(): void;
  onChanged(): void;
  onNotice(message: string): void;
}) {
  const name = connector?.name ?? provider[0]!.toUpperCase() + provider.slice(1);
  if (provider === 'facebook' || provider === 'instagram')
    return (
      <LocalConnectorDialog
        key={provider}
        provider={provider}
        name={name}
        connector={connector}
        onClose={onClose}
        onChanged={onChanged}
        onNotice={onNotice}
      />
    );
  return (
    <ChannelConnectorDialog
      key={provider}
      provider={provider}
      name={name}
      description={
        connector?.description ??
        (provider === 'telegram'
          ? 'Message NotBot in a private chat with your bot.'
          : provider === 'messenger'
            ? 'Chat with NotBot through your own Facebook Page.'
            : 'Chat with NotBot in WhatsApp.')
      }
      manage={connector?.connected}
      onClose={onClose}
      onChanged={onChanged}
      onNotice={onNotice}
    />
  );
}
