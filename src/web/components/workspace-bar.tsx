import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Activity, Task } from '../../shared/contracts';
import { analyticsForCurrentSession } from '../lib/analytics';
import { companionName, subscribeCompanionName } from '../lib/companion';
import { desktopSettingsAvailable } from '../lib/desktop';
import { changeMotion, currentMotion, subscribeMotion } from '../lib/motion-state';
import { changeTheme, currentTheme, subscribeTheme } from '../lib/theme';
import { Moon, Sparkles, Sun } from '../ui/icons';
import { BackgroundActivity } from './background-activity';
import { CompanionCard, CompanionMascot, useCompanionState } from './companion-card';
import './workspace-bar.css';

export function WorkspaceBar({
  onTheme,
  onSettings,
  activity,
  tasks,
  needsYou = false,
}: {
  onTheme(theme: 'light' | 'dark'): Promise<void>;
  onSettings?(trigger: HTMLElement): void;
  activity?: Activity[];
  tasks?: Task[];
  needsYou?: boolean;
}) {
  const [theme, setTheme] = useState(currentTheme);
  const [motion, setMotion] = useState(currentMotion);
  const [companionOpen, setCompanionOpen] = useState(false);
  const name = useSyncExternalStore(subscribeCompanionName, companionName, () => 'NotBot');
  const companion = useCompanionState({ activity, tasks, needsYou });
  const brand = useRef<HTMLDivElement>(null);
  const brandButton = useRef<HTMLButtonElement>(null);
  useEffect(() => subscribeTheme(() => setTheme(currentTheme())), []);
  useEffect(() => subscribeMotion(() => setMotion(currentMotion())), []);
  useEffect(() => {
    if (!companionOpen) return;
    const outside = (event: PointerEvent) => {
      if (!brand.current?.contains(event.target as Node)) setCompanionOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setCompanionOpen(false);
        brandButton.current?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key, true);
    };
  }, [companionOpen]);
  const nextTheme = theme === 'dark' ? 'light' : 'dark';
  const nextMotion = motion === 'reduced' ? 'full' : 'reduced';
  return (
    <header className="workspace-bar" aria-label="Workspace">
      <div className="workspace-bar-brand-wrap" ref={brand}>
        <button
          ref={brandButton}
          type="button"
          className="workspace-bar-brand"
          aria-haspopup="dialog"
          aria-expanded={companionOpen}
          aria-label={`${name} companion`}
          title="Open companion card"
          onClick={() => setCompanionOpen((value) => !value)}
        >
          <span className="workspace-bar-mark">
            <CompanionMascot state={companion} size="sm" />
          </span>
          <span className="workspace-bar-name">{name}</span>
        </button>
        {companionOpen && (
          <div className="companion-popover" role="dialog" aria-label={`${name} companion card`}>
            <CompanionCard variant="popover" state={companion} />
            <button
              type="button"
              className="companion-popover-link"
              onClick={(event) => {
                setCompanionOpen(false);
                onSettings?.(brandButton.current ?? event.currentTarget);
              }}
            >
              Open settings
            </button>
          </div>
        )}
      </div>
      <div className="workspace-bar-meta">
        <span
          className="workspace-bar-mode"
          title="Local-first mode. Your chats, knowledge and connections stay on this computer."
        >
          <span className="workspace-bar-dot" aria-hidden="true" />
          Local-First
        </span>
        <span
          className="workspace-bar-cloud"
          title="NotBot Cloud is not available yet. Everything runs locally for now."
        >
          <span className="workspace-bar-cloud-long">Cloud — </span>Upcoming
        </span>
        <BackgroundActivity activity={activity} tasks={tasks} />
      </div>
      <div className="workspace-bar-controls">
        <button
          type="button"
          className="workspace-bar-button"
          aria-label={`Switch to ${nextTheme} theme`}
          title={`Switch to ${nextTheme === 'dark' ? 'Dark Obsidian' : 'Frosted Light'} glass`}
          onClick={() => {
            if (desktopSettingsAvailable())
              void changeTheme(nextTheme, analyticsForCurrentSession()).catch(() => {});
            else void onTheme(nextTheme).catch(() => {});
          }}
        >
          {theme === 'dark' ? (
            <Sun size={15} aria-hidden="true" />
          ) : (
            <Moon size={15} aria-hidden="true" />
          )}
          <span className="workspace-bar-button-label">{theme === 'dark' ? 'Light' : 'Dark'}</span>
        </button>
        <button
          type="button"
          className="workspace-bar-button"
          aria-pressed={motion === 'reduced'}
          aria-label={
            motion === 'reduced' ? 'Turn animations back on' : 'Reduce animations and motion'
          }
          title={
            motion === 'reduced'
              ? 'Animations are reduced. Turn them back on.'
              : 'Reduce animations and motion.'
          }
          onClick={() => changeMotion(nextMotion)}
        >
          <Sparkles size={15} aria-hidden="true" />
          <span className="workspace-bar-button-label">
            {motion === 'reduced' ? 'Motion off' : 'Motion'}
          </span>
        </button>
      </div>
    </header>
  );
}
