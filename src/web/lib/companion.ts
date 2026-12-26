import type { Activity, Task } from '../../shared/contracts';
import { readUiPreference, writeUiPreference } from './ui-preferences';

export type CompanionState = 'idle' | 'listening' | 'working-in-background' | 'awaiting-approval';

export const companionLabels: Record<CompanionState, string> = {
  idle: 'Idle',
  listening: 'Listening',
  'working-in-background': 'Working in background',
  'awaiting-approval': 'Awaiting approval',
};

export const companionStates: CompanionState[] = [
  'idle',
  'listening',
  'working-in-background',
  'awaiting-approval',
];

export const companionMascotImages: Record<CompanionState, string> = {
  idle: '/mascot/default.png',
  listening: '/mascot/headphones.png',
  'working-in-background': '/mascot/cap.png',
  'awaiting-approval': '/mascot/glasses-scarf.png',
};

export const companionPoses: Array<{
  image: string;
  label: string;
  state?: CompanionState;
}> = [
  { image: '/mascot/default.png', label: 'Idle', state: 'idle' },
  { image: '/mascot/headphones.png', label: 'Listening', state: 'listening' },
  { image: '/mascot/cap.png', label: 'Working in background', state: 'working-in-background' },
  { image: '/mascot/travel.png', label: 'On the move' },
  { image: '/mascot/glasses-scarf.png', label: 'Awaiting approval', state: 'awaiting-approval' },
];

export const companionVoiceNotes = [
  {
    title: 'Speed',
    body: 'Calm, natural pace; short sentences leave room for spoken replies.',
  },
  {
    title: 'Tone',
    body: 'Warm, direct and clear, with normal capitalization and no inferred style.',
  },
  {
    title: 'Language mirroring',
    body: 'Replies follow your latest message in Bangla or English. Pasted content never changes the conversation language.',
  },
  {
    title: 'Motion',
    body: 'Mascot motion pauses when Motion is off or your system asks for reduced motion.',
  },
];

const nameEvent = 'notbot:companion-name';
const listeningEvent = 'notbot:companion-listening';
let listening = false;

export function companionName() {
  const saved = readUiPreference('notbot.mascot-name')?.trim();
  return saved ? saved.slice(0, 32) : 'NotBot';
}

export function changeCompanionName(value: string) {
  const next = value.trim().slice(0, 32) || 'NotBot';
  writeUiPreference('notbot.mascot-name', next);
  window.dispatchEvent(new Event(nameEvent));
  return next;
}

export function subscribeCompanionName(listener: () => void) {
  window.addEventListener(nameEvent, listener);
  return () => window.removeEventListener(nameEvent, listener);
}

export function isCompanionListening() {
  return listening;
}

export function setCompanionListening(value: boolean) {
  if (listening === value) return;
  listening = value;
  window.dispatchEvent(new Event(listeningEvent));
}

export function subscribeCompanionListening(listener: () => void) {
  window.addEventListener(listeningEvent, listener);
  return () => window.removeEventListener(listeningEvent, listener);
}

export function companionStateOf({
  listening: listen = false,
  activity,
  tasks,
  needsYou = false,
}: {
  listening?: boolean;
  activity?: Activity[];
  tasks?: Task[];
  needsYou?: boolean;
}): CompanionState {
  if (needsYou) return 'awaiting-approval';
  if (listen) return 'listening';
  if (activity?.some((item) => item.background)) return 'working-in-background';
  const foreground = new Set(
    activity?.flatMap((item) => (!item.background && item.taskId ? [item.taskId] : [])) ?? [],
  );
  if (
    tasks?.some(
      (task) => (task.status === 'queued' || task.status === 'working') && !foreground.has(task.id),
    )
  )
    return 'working-in-background';
  return 'idle';
}
