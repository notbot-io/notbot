import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AccountPreferences } from '../../shared/account';
import type { Activity, Task } from '../../shared/contracts';
import { taskHeadline, taskLabels } from '../../shared/task-status';
import { api, errorMessage } from '../lib/api';
import { navigate } from '../lib/navigation';
import { savePreferences } from '../lib/preferences';
import { usePageData } from '../hooks/use-page-data';
import { ChevronDown, CircleAlert, LoaderCircle, Pause, Play, RefreshCw } from '../ui/icons';
import './background-activity.css';

type ChannelStatus = {
  provider: string;
  status: 'disabled' | 'setup_required' | 'configured';
  available?: boolean;
  error?: string;
};

type ChannelSetup = {
  provider: string;
  enabled: boolean;
  mode?: 'polling' | 'webhook' | 'linked';
  connectionState?: string;
  webhookStatus?: 'registered' | 'manual_setup' | 'registration_pending';
  accountName?: string;
  accountHandle?: string;
};

const channelProviders = [
  { id: 'telegram', name: 'Telegram' },
  { id: 'whatsapp', name: 'WhatsApp' },
  { id: 'messenger', name: 'Facebook Messenger' },
];

const modeLabels: Record<string, string> = {
  polling: 'Polling',
  webhook: 'Webhook',
  linked: 'Linked device',
};

function channelLabel(status?: ChannelStatus, setup?: ChannelSetup) {
  if (!status && !setup) return { label: 'Checking…', state: 'checking' };
  if (status?.available === false) return { label: 'Connection failed', state: 'failed' };
  if (setup?.enabled || status?.status === 'configured') {
    if (setup?.webhookStatus === 'registration_pending')
      return { label: 'Webhook pending', state: 'setup' };
    const mode = setup?.mode ? modeLabels[setup.mode] : undefined;
    if (setup?.mode === 'linked' && setup.connectionState && setup.connectionState !== 'connected')
      return { label: 'Reconnect needed', state: 'setup' };
    return { label: mode ? `Connected · ${mode}` : 'Connected', state: 'connected' };
  }
  if (status?.status === 'setup_required') return { label: 'Setup needed', state: 'setup' };
  return { label: 'Not configured', state: 'off' };
}

export function BackgroundActivity({ activity, tasks }: { activity?: Activity[]; tasks?: Task[] }) {
  const [open, setOpen] = useState(false);
  const [channels, setChannels] = useState<ChannelStatus[] | null>(null);
  const [setups, setSetups] = useState<ChannelSetup[] | null>(null);
  const [channelError, setChannelError] = useState('');
  const [channelLoading, setChannelLoading] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [pauseError, setPauseError] = useState('');
  const wrap = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const [drawerBox, setDrawerBox] = useState({ top: 0, left: 12, maxHeight: 560 });
  const preferences = usePageData<AccountPreferences>('/api/preferences');
  const paused = preferences.data?.proactivePaused ?? false;

  const background = activity?.filter((item) => item.background) ?? [];
  const foregroundTasks = new Set(
    activity?.flatMap((item) => (!item.background && item.taskId ? [item.taskId] : [])) ?? [],
  );
  const backgroundTaskIds = new Set(
    background.flatMap((item) => (item.taskId ? [item.taskId] : [])),
  );
  const queuedTasks = (tasks ?? []).filter(
    (task) =>
      (task.status === 'queued' || task.status === 'working') &&
      !foregroundTasks.has(task.id) &&
      !backgroundTaskIds.has(task.id),
  );
  const count = background.length + queuedTasks.length;
  const completedTasks = (tasks ?? [])
    .filter(
      (task) =>
        (task.status === 'done' || task.status === 'failed' || task.status === 'cancelled') &&
        !backgroundTaskIds.has(task.id),
    )
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
    .slice(0, 4);

  const loadChannels = useCallback(async () => {
    setChannelLoading(true);
    setChannelError('');
    try {
      const [status, setup] = await Promise.all([
        api<{ channels: ChannelStatus[]; error: string | null }>('/api/channels', {
          cache: 'no-store',
        }),
        api<{ ready: boolean; channels: ChannelSetup[] }>('/api/channel-settings', {
          cache: 'no-store',
        }),
      ]);
      setChannels(status.channels);
      if (status.error) setChannelError(status.error);
      setSetups(setup.channels);
    } catch (cause) {
      setChannelError(errorMessage(cause));
    } finally {
      setChannelLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadChannels();
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadChannels();
    };
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [open, loadChannels]);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = pill.current;
      if (!anchor) return;
      const rect = anchor.getBoundingClientRect();
      const width = Math.min(380, window.innerWidth - 24);
      const left = Math.max(12, Math.min(rect.right - width, window.innerWidth - 12 - width));
      const top = Math.max(12, Math.min(rect.bottom + 10, window.innerHeight - 160));
      setDrawerBox({
        top,
        left,
        maxHeight: Math.min(560, Math.max(180, window.innerHeight - top - 12)),
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!wrap.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [open]);

  async function togglePaused() {
    if (pauseBusy) return;
    setPauseBusy(true);
    setPauseError('');
    try {
      await savePreferences({ proactivePaused: !paused });
    } catch (cause) {
      setPauseError(errorMessage(cause));
    } finally {
      setPauseBusy(false);
    }
  }

  return (
    <div className="background-activity" ref={wrap}>
      <button
        ref={pill}
        type="button"
        className="background-activity-pill"
        aria-expanded={open}
        aria-controls="background-activity-drawer"
        title="Background activity on this computer"
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className="background-activity-pip"
          data-running={count > 0 || undefined}
          data-paused={paused || undefined}
          aria-hidden="true"
        />
        <span className="background-activity-label">
          {count > 0 ? `${count} active` : 'Activity'}
        </span>
        <ChevronDown size={13} aria-hidden="true" data-open={open || undefined} />
      </button>
      {open && (
        <section
          id="background-activity-drawer"
          className="background-activity-drawer"
          aria-label="Background activity"
          style={{
            top: drawerBox.top,
            left: drawerBox.left,
            maxHeight: drawerBox.maxHeight,
          }}
        >
          <header className="background-activity-head">
            <div>
              <h3>Background activity</h3>
              <p>Queued and running local jobs.</p>
            </div>
            <button
              type="button"
              className="background-activity-icon-button"
              aria-label="Refresh background activity"
              title="Refresh"
              disabled={channelLoading}
              onClick={() => void loadChannels()}
            >
              <RefreshCw size={14} className={channelLoading ? 'spin' : undefined} />
            </button>
          </header>
          <div className="background-activity-pause">
            <div>
              <strong>{paused ? 'Background work is paused' : 'Background work is on'}</strong>
              <p>
                {paused
                  ? 'Automatic email checks and proactive work wait until you resume.'
                  : 'Inbox checks and proactive work run on this computer, within their limit.'}
              </p>
            </div>
            <button
              type="button"
              className="background-activity-action"
              disabled={pauseBusy || !preferences.data}
              onClick={() => void togglePaused()}
            >
              {pauseBusy ? (
                <LoaderCircle size={14} className="spin" aria-hidden="true" />
              ) : paused ? (
                <Play size={14} aria-hidden="true" />
              ) : (
                <Pause size={14} aria-hidden="true" />
              )}
              {pauseBusy ? 'Saving…' : paused ? 'Resume' : 'Pause'}
            </button>
          </div>
          {pauseError && (
            <p className="background-activity-error" role="alert">
              {pauseError}
            </p>
          )}
          <div className="background-activity-section">
            <h4>Jobs</h4>
            {count === 0 ? (
              <p className="background-activity-empty">
                Nothing is running in the background. Scheduled tasks and message checks appear here
                when they start.
              </p>
            ) : (
              <ul className="background-activity-jobs">
                {background.map((item) => (
                  <li key={`${item.turnId}:${item.taskId ?? item.title ?? ''}`}>
                    <span className="background-activity-job-dot is-running" aria-hidden="true" />
                    <div>
                      <strong>{item.title || 'Background job'}</strong>
                      <span>
                        {[item.doing === 'queued' ? 'Queued' : 'Running', item.step, item.site]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                  </li>
                ))}
                {queuedTasks.map((task) => (
                  <li key={task.id}>
                    <span
                      className={`background-activity-job-dot${task.status === 'queued' ? ' is-queued' : ' is-running'}`}
                      aria-hidden="true"
                    />
                    <div>
                      <strong>{task.title}</strong>
                      <span>
                        {task.status === 'queued' ? 'Queued' : 'Running'}
                        {task.now ? ` · ${task.now}` : ''}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
          {completedTasks.length > 0 && (
            <div className="background-activity-section">
              <h4>Recent completions</h4>
              <ul className="background-activity-jobs">
                {completedTasks.map((task) => (
                  <li key={task.id}>
                    <span
                      className={`background-activity-job-dot is-${task.status}`}
                      aria-hidden="true"
                    />
                    <div>
                      <strong>{task.title}</strong>
                      <span>
                        {taskLabels[task.status]} · {taskHeadline(task)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <div className="background-activity-section">
            <h4>Channels</h4>
            {channelError && (
              <p className="background-activity-error" role="alert">
                <CircleAlert size={13} aria-hidden="true" />
                {channelError}
              </p>
            )}
            <ul className="background-activity-channels">
              {channelProviders.map((provider) => {
                const status = channels?.find((item) => item.provider === provider.id);
                const setup = setups?.find((item) => item.provider === provider.id);
                const label = channelLabel(status, setup);
                return (
                  <li key={provider.id}>
                    <img src={`/logos/${provider.id}.svg`} alt="" width={18} height={18} />
                    <span className="background-activity-channel-name">{provider.name}</span>
                    <span className="background-activity-channel-state" data-state={label.state}>
                      {label.label}
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
          <footer className="background-activity-foot">
            <span className="background-activity-local">Local-first · no cloud relay</span>
            <div>
              <button
                type="button"
                className="background-activity-link"
                onClick={() => {
                  setOpen(false);
                  navigate('/tasks');
                }}
              >
                Schedules
              </button>
              <button
                type="button"
                className="background-activity-link"
                onClick={() => {
                  setOpen(false);
                  navigate('/channels');
                }}
              >
                Channels
              </button>
              <button
                type="button"
                className="background-activity-link"
                onClick={() => {
                  setOpen(false);
                  navigate('/agent');
                }}
              >
                Approvals
              </button>
            </div>
          </footer>
        </section>
      )}
    </div>
  );
}
