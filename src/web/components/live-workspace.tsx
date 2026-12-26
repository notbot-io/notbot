import { useEffect } from 'react';
import type { AgentWorkspaceView } from '../../shared/agent';
import { usePageData } from '../hooks/use-page-data';
import { BrowserScreen } from './browser-screen';
import { Button, Notice } from '../ui/ui';
import { Monitor, X } from '../ui/icons';
import '../pages/browser.css';
import './agent-panels.css';

function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function LiveWorkspacePanel({ onClose }: { onClose(): void }) {
  const { data, error, refresh } = usePageData<AgentWorkspaceView>('/api/agent/workspace');

  useEffect(() => {
    const timer = window.setInterval(() => void refresh(), 1500);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const activity = data?.activity ?? [];
  const events = data?.events ?? [];
  return (
    <aside className="agent-side-panel" aria-label="Live workspace">
      <header className="agent-side-head">
        <div>
          <span className="agent-side-kicker">Live preview</span>
          <h2>Workspace &amp; browser</h2>
        </div>
        <Button variant="ghost" size="icon" aria-label="Close live workspace" onClick={onClose}>
          <X size={16} aria-hidden="true" />
        </Button>
      </header>
      <div className="agent-side-body">
        <p className="agent-side-note">
          Live browser frames and action logs for work in this conversation. Desktop and app actions
          stay opt-in and run only in work you started, within approved local tools.
        </p>
        {error && <Notice>{error}</Notice>}
        <section className="live-workspace-section" aria-label="Browser preview">
          <h3>Browser preview</h3>
          <BrowserScreen
            data={{ currentBrowser: data?.browser ?? null }}
            onStopped={() => void refresh()}
          />
        </section>
        <section className="live-workspace-section" aria-label="Live activity">
          <h3>Active work</h3>
          {activity.length === 0 ? (
            <div className="live-workspace-empty">
              <Monitor size={18} aria-hidden="true" />
              <p>No active job in this conversation.</p>
            </div>
          ) : (
            <ul className="live-workspace-activity">
              {activity.map((item) => (
                <li key={`${item.turnId}:${item.taskId ?? ''}:${item.runId ?? ''}`}>
                  <span className="live-workspace-dot" data-doing={item.doing} aria-hidden="true" />
                  <div>
                    <strong>{item.title || 'Current task'}</strong>
                    <p>
                      {item.step ||
                        item.tool ||
                        (item.doing === 'model' ? 'Thinking…' : 'Working…')}
                      {item.site ? ` · ${item.site}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="live-workspace-section" aria-label="Action log">
          <h3>Step &amp; tool log</h3>
          {events.length === 0 ? (
            <p className="agent-side-note">
              Browser steps, tool calls and checkpoints appear here while NotBot works.
            </p>
          ) : (
            <ol className="live-workspace-events">
              {events.map((event) => (
                <li key={event.id} data-type={event.type}>
                  <time dateTime={event.createdAt}>{formatTime(event.createdAt)}</time>
                  <span>
                    {event.summary}
                    {event.site ? ` · ${event.site}` : ''}
                  </span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </aside>
  );
}
