import { useState, type FormEvent } from 'react';
import { EyeOff } from 'lucide-react';
import { connectToServer, sessionStore } from '../lib/session';
import { BrandMark } from './brand';
import { PasswordInput } from '../ui/password-input';
import { Button, Field, Notice } from '../ui/controls';
import '../ui/password-input.css';

export function ServerAccess({ onConnected }: { onConnected(): Promise<boolean> }) {
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !key.trim()) return;
    setBusy(true);
    setError('');
    const failure = await connectToServer(key, onConnected);
    if (failure) setError(failure);
    else setKey('');
    setBusy(false);
  }
  return (
    <main className="server-access-page">
      <form
        method="post"
        className="server-access"
        aria-labelledby="server-access-title"
        onSubmit={(event) => void connect(event)}
      >
        <header className="server-access-header">
          <BrandMark hero />
          <h1 id="server-access-title">Connect to NotBot</h1>
          <p>
            This server runs your assistant. Every browser and app you connect to it shares the same
            chats, files and connected apps.
          </p>
        </header>
        <Field
          label="Authentication token"
          hint="Find NOTBOT_AUTH_TOKEN in the server's .env or .env.local file. For a local source install, use the access link printed when NotBot starts."
        >
          <PasswordInput
            name="token"
            autoComplete="current-password"
            revealLabel="authentication token"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            required
            disabled={busy}
          />
        </Field>
        {error && <Notice>{error}</Notice>}
        <Button type="submit" disabled={busy || !key.trim()}>
          {busy ? 'Connecting…' : 'Connect'}
        </Button>
        <p className="server-access-note">
          Keep this token private. It gives full access to your assistant.{' '}
          <a
            className="ob-link"
            href="/docs/deploy/self-host/"
            target="_blank"
            rel="noreferrer"
          >
            Read the self-host guide
          </a>
        </p>
      </form>
    </main>
  );
}

export function AccessTemplate() {
  return (
    <>
      <template id="access">
        <ServerAccess onConnected={sessionStore.refresh} />
      </template>
      <template id="hide-token">
        <EyeOff size={18} aria-hidden="true" />
      </template>
      <template id="access-error">
        <Notice>{null}</Notice>
      </template>
    </>
  );
}
