import { useRef } from 'react';
import type { ClayAvatarConfig } from '../../shared/clay-avatar';
import { analyticsForCurrentSession } from '../lib/analytics';
import { useClayAvailable } from '../lib/clay-avatar';
import { ClayAvatar } from './clay-avatar';
import { CalendarClock, MessageCircle, Users } from '../ui/icons';
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle } from '../ui/ui';
import './meet-bots.css';

const avatars: ClayAvatarConfig[] = [
  { color: 'skyBlue', character: 'notbot' },
  { color: 'blushPink', character: 'notbot' },
  { color: 'mint', character: 'notbot' },
  { color: 'lavender', character: 'notbot' },
  { color: 'peach', character: 'notbot' },
  { color: 'gold', character: 'notbot' },
  { color: 'charcoal', character: 'notbot' },
];

const features = [
  {
    icon: MessageCircle,
    title: 'Its own chat and job',
    text: 'Give each NotBot one job and talk to it in its own chat.',
  },
  {
    icon: CalendarClock,
    title: 'Works on its own',
    text: 'It runs its own tasks and schedules. You see them in its panel.',
  },
  {
    icon: Users,
    title: 'One shared memory',
    text: 'Every NotBot knows what you’ve told the others, and keeps its own work notes and files.',
  },
];

function Parade() {
  const available = useClayAvailable();
  if (!available) return null;
  const row = (copy: number) =>
    avatars.map((config, index) => (
      <span key={`${copy}-${config.color}`} className="meet-bots-walker">
        <span style={{ animationDelay: `${index * 0.18}s` }}>
          <ClayAvatar config={config} animated={false} size={76} />
        </span>
        <i />
      </span>
    ));
  return (
    <div className="meet-bots-parade" aria-hidden="true">
      <div>
        {row(0)}
        {row(1)}
      </div>
    </div>
  );
}

export default function MeetBots({ onDone, onCreate }: { onDone(): void; onCreate(): void }) {
  const answered = useRef(false);
  const answer = (choice: 'create' | 'later' | 'close') => {
    if (answered.current) return;
    answered.current = true;
    analyticsForCurrentSession()('bots_intro_answered', { choice });
    onDone();
    if (choice === 'create') onCreate();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && answer('close')}>
      <DialogContent className="meet-bots">
        <Parade />
        <div className="meet-bots-body">
          <div className="meet-bots-head">
            <span className="meet-bots-new">New</span>
            <DialogTitle>Meet your bots</DialogTitle>
            <DialogDescription>
              Now every job can have its own NotBot, so more gets done without more on your plate.
            </DialogDescription>
          </div>
          <ul className="meet-bots-features">
            {features.map(({ icon: Icon, title, text }) => (
              <li key={title}>
                <span>
                  <Icon size={18} aria-hidden="true" />
                </span>
                <div>
                  <b>{title}</b>
                  <p>{text}</p>
                </div>
              </li>
            ))}
          </ul>
          <div className="meet-bots-actions">
            <Button onClick={() => answer('create')}>Create a new NotBot</Button>
            <Button variant="ghost" onClick={() => answer('later')}>
              Maybe later
            </Button>
          </div>
          <p className="meet-bots-note">The avatars are an early look and will change.</p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
