type UiPreference =
  | 'notbot.side-panel'
  | 'notbot.sidebar-width'
  | 'notbot.chat-layout'
  | 'notbot.artifact-width'
  | 'notbot.artifacts-view'
  | 'notbot.artifacts-sort'
  | 'notbot.trace-open'
  | 'notbot.trace-width'
  | 'notbot.mascot-name'
  | `notbot.feedback.discovery.${string}`
  | `notbot.feedback.report.${string}`
  | `notbot.panel-first.${string}`;

export function readUiPreference(key: UiPreference) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeUiPreference(key: UiPreference, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {}
}
