import type { ReactNode } from 'react';
import { sidebarItems } from '../lib/navigation';
import './page-title.css';

const subtitles: Record<string, string> = {
  '/agent': 'Permissions, approvals, audit, local tools and inbox.',
  '/tasks': 'Every schedule in one place.',
  '/knowledge': 'Local index of your chats, files, memories and tools.',
};

export const pagesWithOwnHeader = new Set([
  '/agent',
  '/artifacts',
  '/apps',
  '/channels',
  '/knowledge',
  '/automation/auto-reply',
]);

export function PageHeader({
  path,
  large = false,
  children,
}: {
  path: string;
  large?: boolean;
  children?: ReactNode;
}) {
  const item = sidebarItems.find((entry) => entry.path === path && entry.path !== '/');
  if (!item) return null;
  return (
    <header className={large ? 'chat-header page-header is-large' : 'chat-header page-header'}>
      <div className="chat-header-copy">
        <h1>{item.label}</h1>
        {subtitles[path] && <p>{subtitles[path]}</p>}
      </div>
      {children}
    </header>
  );
}
