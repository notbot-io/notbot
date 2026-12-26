import appPages from './app-pages.json' with { type: 'json' };
import { preparedWorkId } from './app-identifiers.ts';

export { appPages };
export { botIdOf, preparedWorkId } from './app-identifiers.ts';

export function appPagePath(path: string) {
  if (path === '/trust') return '/usage';
  if (path === '/memory') return '/settings/memory';
  if (preparedWorkId(path)) return path as `/prepared/${string}`;
  return Object.hasOwn(appPages, path) ? (path as keyof typeof appPages) : null;
}

export const appPageLinks = Object.entries(appPages)
  .map(([path, label]) => `[${label}](${path})`)
  .join(', ');

export function appPageUrl(path: NonNullable<ReturnType<typeof appPagePath>>) {
  return `https://github.com/notbot-io/notbot/blob/main/docs/open/#${path}`;
}
