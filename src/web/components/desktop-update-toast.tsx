import { useEffect, useState } from 'react';
import {
  type DesktopUpdateStatus,
  desktopUpdateStatus,
  dismissDesktopUpdate,
  downloadDesktopUpdate,
  retryDesktopUpdate,
  subscribeDesktopUpdateStatus,
} from '../lib/desktop';
import { Button } from '../ui/controls';
import './desktop-update-toast.css';

type Pending = { key: string; action: 'retry' | 'dismiss' };
type Failed = { key: string; message: string };

function failureHeading(phase: 'checking' | 'preparing' | 'downloading' | 'restart'): string {
  switch (phase) {
    case 'checking':
      return 'NotBot could not check for updates';
    case 'preparing':
      return 'NotBot could not prepare the update';
    case 'downloading':
      return 'NotBot could not download the update';
    case 'restart':
      return 'NotBot could not restart to update';
  }
}

export function DesktopUpdateToast() {
  const [status, setStatus] = useState<DesktopUpdateStatus | undefined>();
  const [pending, setPending] = useState<Pending | undefined>();
  const [failed, setFailed] = useState<Failed | undefined>();

  useEffect(() => {
    let active = true;
    let received = false;
    const stop = subscribeDesktopUpdateStatus((next) => {
      received = true;
      setStatus(next);
    });
    void desktopUpdateStatus()?.then((initial) => {
      if (active && !received && initial) setStatus(initial);
    });
    return () => {
      active = false;
      stop();
    };
  }, []);

  const failure = status?.failure && !status.failure.dismissed ? status.failure : undefined;
  const activeKey = failure ? `failure:${failure.id}` : undefined;
  useEffect(() => {
    setFailed((current) => (current && current.key === activeKey ? current : undefined));
  }, [activeKey]);

  if (!status || !failure) return null;

  const busy = pending?.key === activeKey;
  const retrying = busy && pending?.action === 'retry';
  const dismissing = busy && pending?.action === 'dismiss';
  const run = (action: Pending['action'], work: () => Promise<void>) => {
    setPending({ key: `failure:${failure.id}`, action });
    setFailed(undefined);
    void work()
      .catch((error) => setFailed({ key: `failure:${failure.id}`, message: error.message }))
      .finally(() => setPending(undefined));
  };
  return (
    <aside className="desktop-update-toast" role="alert" aria-live="assertive">
      <div className="desktop-update-toast-content">
        <strong>{failureHeading(failure.phase)}</strong>
        <p>{failure.message}</p>
        {failed && failed.key === activeKey && <p role="alert">{failed.message}</p>}
        <div className="desktop-update-toast-actions">
          <Button
            size="sm"
            disabled={busy || status.checking}
            onClick={() => run('retry', () => retryDesktopUpdate(failure.id))}
          >
            {retrying || status.checking ? 'Please wait…' : 'Try again'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              void downloadDesktopUpdate().catch((error) =>
                setFailed({ key: `failure:${failure.id}`, message: error.message }),
              );
            }}
          >
            Download update
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={dismissing}
            onClick={() => run('dismiss', () => dismissDesktopUpdate(failure.id))}
          >
            Dismiss
          </Button>
        </div>
      </div>
    </aside>
  );
}
