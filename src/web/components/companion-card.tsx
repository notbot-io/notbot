import { useEffect, useState, useSyncExternalStore } from 'react';
import type { Activity, Task } from '../../shared/contracts';
import {
  changeCompanionName,
  companionLabels,
  companionMascotImages,
  companionName,
  companionPoses,
  companionStateOf,
  companionVoiceNotes,
  isCompanionListening,
  subscribeCompanionListening,
  subscribeCompanionName,
  type CompanionState,
} from '../lib/companion';
import { ShieldCheck } from '../ui/common-icons';
import { Button, Input } from '../ui/ui';
import './companion-card.css';

export function useCompanionState(hints?: {
  activity?: Activity[];
  tasks?: Task[];
  needsYou?: boolean;
}): CompanionState {
  const listening = useSyncExternalStore(
    subscribeCompanionListening,
    isCompanionListening,
    () => false,
  );
  return companionStateOf({ ...hints, listening });
}

export function CompanionMascot({
  state = 'idle',
  size = 'md',
  ground = false,
}: {
  state?: CompanionState;
  size?: 'sm' | 'md' | 'hero' | 'xl';
  ground?: boolean;
}) {
  const [src, setSrc] = useState(companionMascotImages[state]);
  useEffect(() => setSrc(companionMascotImages[state]), [state]);
  return (
    <span
      className={`companion-mascot companion-mascot-${size}${ground ? ' companion-mascot-ground' : ''}`}
      data-state={state}
      aria-hidden="true"
    >
      <img
        src={src}
        alt=""
        draggable={false}
        onError={() => {
          if (src !== companionMascotImages.idle) setSrc(companionMascotImages.idle);
        }}
      />
    </span>
  );
}

export function CompanionCard({
  variant = 'settings',
  state,
  activity,
  tasks,
  needsYou,
  className = '',
}: {
  variant?: 'settings' | 'popover';
  state?: CompanionState;
  activity?: Activity[];
  tasks?: Task[];
  needsYou?: boolean;
  className?: string;
}) {
  const name = useSyncExternalStore(subscribeCompanionName, companionName, () => 'NotBot');
  const live = useCompanionState({ activity, tasks, needsYou });
  const active = state ?? live;
  const [draft, setDraft] = useState(name);
  useEffect(() => setDraft(name), [name]);
  const save = () => {
    const next = changeCompanionName(draft);
    setDraft(next);
  };
  const changed = draft.trim() !== name && (draft.trim() || 'NotBot') !== name;
  return (
    <section
      className={`companion-card companion-card-${variant} ${className}`}
      aria-label={`${name} companion`}
    >
      <header className="companion-card-head">
        <CompanionMascot state={active} size={variant === 'popover' ? 'md' : 'hero'} ground />
        <div className="companion-card-id">
          <div className="companion-card-title">
            <strong>{name}</strong>
            <span className="companion-state-badge" data-state={active}>
              <span className="companion-state-dot" aria-hidden="true" />
              {companionLabels[active]}
            </span>
          </div>
          <p className="companion-card-role">Your local-first companion on this computer.</p>
        </div>
      </header>
      {variant === 'settings' && (
        <label className="companion-name-field">
          <span>Display name</span>
          <div className="companion-name-row">
            <Input
              value={draft}
              maxLength={32}
              autoComplete="off"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  save();
                }
              }}
            />
            {changed && (
              <Button type="button" size="sm" variant="outline" onClick={save}>
                Save
              </Button>
            )}
          </div>
          <span className="companion-hint">
            Default is NotBot. Shown in the header, chat and companion card.
          </span>
        </label>
      )}
      <div className="companion-ask">
        <span className="companion-ask-icon" aria-hidden="true">
          <ShieldCheck size={18} />
        </span>
        <div>
          <strong>
            Asks before acting
            <span className="companion-ask-badge">Confirmation on</span>
          </strong>
          <p>
            Gmail, WhatsApp, Facebook, Instagram and Telegram sends wait for your OK. Your own
            message or a rule can cover a step; everything else asks first.
          </p>
        </div>
      </div>
      {variant === 'settings' && (
        <>
          <div className="companion-block">
            <h4>Voice &amp; language notes</h4>
            <ul className="companion-tone-list">
              {companionVoiceNotes.map((note) => (
                <li key={note.title}>
                  <b>{note.title}.</b> {note.body}
                </li>
              ))}
            </ul>
          </div>
          <div className="companion-block">
            <h4>Companion poses</h4>
            <ul className="companion-pose-list">
              {companionPoses.map((pose) => (
                <li
                  key={pose.image}
                  data-state={pose.state}
                  data-active={(pose.state ? pose.state === active : false) || undefined}
                >
                  <img src={pose.image} alt="" width={34} height={34} draggable={false} />
                  <span>{pose.label}</span>
                </li>
              ))}
            </ul>
            <p className="companion-hint">
              Poses follow companion state, the Motion setting and your system motion preference.
            </p>
          </div>
        </>
      )}
    </section>
  );
}
