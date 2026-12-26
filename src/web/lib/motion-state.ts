export type MotionPreference = 'full' | 'reduced';

const storageKey = 'notbot.motion';
const changeEvent = 'notbot:motion';

function systemReduced() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

function savedMotion(): MotionPreference | undefined {
  try {
    const value = window.localStorage.getItem(storageKey);
    return value === 'full' || value === 'reduced' ? value : undefined;
  } catch {
    return undefined;
  }
}

function applyMotion(value: MotionPreference) {
  document.documentElement.dataset.motion = value;
  window.dispatchEvent(new Event(changeEvent));
}

export function currentMotion(): MotionPreference {
  return document.documentElement.dataset.motion === 'reduced' ? 'reduced' : 'full';
}

export function changeMotion(value: MotionPreference) {
  try {
    window.localStorage.setItem(storageKey, value);
  } catch {}
  applyMotion(value);
}

export function subscribeMotion(listener: () => void) {
  window.addEventListener(changeEvent, listener);
  return () => window.removeEventListener(changeEvent, listener);
}

export function initializeMotion() {
  const system = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const update = () => {
    if (savedMotion() !== undefined) return;
    applyMotion(systemReduced() ? 'reduced' : 'full');
  };
  applyMotion(savedMotion() ?? (systemReduced() ? 'reduced' : 'full'));
  system?.addEventListener('change', update);
  const storage = (event: StorageEvent) => {
    if (event.key !== storageKey && event.key !== null) return;
    applyMotion(savedMotion() ?? (systemReduced() ? 'reduced' : 'full'));
  };
  window.addEventListener('storage', storage);
  return () => {
    system?.removeEventListener('change', update);
    window.removeEventListener('storage', storage);
  };
}
