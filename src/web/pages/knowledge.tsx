import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import {
  api,
  apiResponse,
  errorMessage,
} from '../lib/api';
import type {
  LocalKnowledgeKind,
  LocalKnowledgeResponse,
  LocalKnowledgeSearchResponse,
} from '../../shared/knowledge';
import { Button, Input, Notice } from '../ui/controls';
import { Download, Search } from '../ui/common-icons';
import { RotateCcw } from 'lucide-react';
import { UpcomingCloudBadge } from '../components/upcoming-cloud';
import './knowledge.css';

const cacheKey = 'notbot.knowledge.cache.v1';
const kindLabels: Record<LocalKnowledgeKind, string> = {
  chat: 'Chat',
  file: 'File',
  memory: 'Memory',
  bot: 'Bot',
  tool: 'Tool',
};

function readCache(): LocalKnowledgeResponse | null {
  try {
    const raw = localStorage.getItem(cacheKey);
    if (!raw) return null;
    const value = JSON.parse(raw) as LocalKnowledgeResponse;
    return value && typeof value.indexedItems === 'number' ? value : null;
  } catch {
    return null;
  }
}

function writeCache(value: LocalKnowledgeResponse) {
  try {
    localStorage.setItem(cacheKey, JSON.stringify(value));
  } catch {}
}

function formatTime(value: string | null) {
  if (!value) return 'Not synced yet';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Unknown';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function Knowledge() {
  const [data, setData] = useState<LocalKnowledgeResponse | null>(() => readCache());
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(!data);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [results, setResults] = useState<LocalKnowledgeSearchResponse['results'] | null>(null);
  const [searching, setSearching] = useState(false);
  const active = useRef(true);
  const channel = useRef<BroadcastChannel | null>(null);

  const load = useCallback(async (force = false) => {
    try {
      const next = force
        ? await api<LocalKnowledgeResponse>('/api/knowledge/reindex', { method: 'POST' })
        : await api<LocalKnowledgeResponse>('/api/knowledge');
      if (!active.current) return;
      setData(next);
      writeCache(next);
      setError('');
    } catch (cause) {
      if (!active.current) return;
      setError(errorMessage(cause));
    } finally {
      if (active.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    active.current = true;
    void load();
    const visible = () => {
      if (document.visibilityState === 'visible') void load();
    };
    const timer = window.setInterval(() => void load(), 15_000);
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', visible);
    if (typeof BroadcastChannel !== 'undefined') {
      channel.current = new BroadcastChannel('notbot.knowledge');
      channel.current.onmessage = () => void load();
    }
    return () => {
      active.current = false;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', visible);
      channel.current?.close();
      channel.current = null;
    };
  }, [load]);

  async function reindex() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await load(true);
      channel.current?.postMessage({ type: 'refresh' });
    } finally {
      setBusy(false);
    }
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = query.trim();
    if (!value || searching) return;
    setSearching(true);
    setError('');
    try {
      const next = await api<LocalKnowledgeSearchResponse>(
        `/api/knowledge/search?q=${encodeURIComponent(value)}`,
      );
      if (!active.current) return;
      setSearched(value);
      setResults(next.results);
    } catch (cause) {
      if (active.current) setError(errorMessage(cause));
    } finally {
      if (active.current) setSearching(false);
    }
  }

  async function backup() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const response = await apiResponse('/api/knowledge/export');
      const blob = await response.blob();
      const disposition = response.headers.get('Content-Disposition') ?? '';
      const name = /filename="([^"]+)"/.exec(disposition)?.[1] ?? 'notbot-local-knowledge.json';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      if (active.current) setError(errorMessage(cause));
    } finally {
      if (active.current) setBusy(false);
    }
  }

  const counts = data?.counts;
  const previews = results ?? data?.recent ?? [];
  return (
    <div className="content-page secondary-page knowledge-page">
      <header className="secondary-heading knowledge-heading">
        <div>
          <h1>Local Knowledge</h1>
          <p>Your chats, files, memories and tools stay indexed on this computer.</p>
        </div>
        <div className="knowledge-actions">
          <Button variant="outline" onClick={() => void reindex()} disabled={busy}>
            <RotateCcw size={16} aria-hidden="true" />
            {busy ? 'Working…' : 'Sync now'}
          </Button>
          <Button variant="outline" onClick={() => void backup()} disabled={busy}>
            <Download size={16} aria-hidden="true" />
            Export backup
          </Button>
        </div>
      </header>

      {error && <Notice kind="error">{error}</Notice>}

      <section className="knowledge-status" aria-label="Local Knowledge status">
        <article className="knowledge-card knowledge-card-mode">
          <span className="knowledge-label">Mode</span>
          <strong>Local-only</strong>
          <span className="knowledge-note">No cloud requests. Data never leaves this computer.</span>
        </article>
        <article className="knowledge-card">
          <span className="knowledge-label">Indexed items</span>
          <strong>{loading && !data ? '…' : (data?.indexedItems ?? 0).toLocaleString()}</strong>
          <span className="knowledge-note">
            {counts
              ? `${counts.chat} chats · ${counts.file} files · ${counts.memory} memories · ${counts.bot} bots · ${counts.tool} tools`
              : 'Reading the local index.'}
          </span>
        </article>
        <article className="knowledge-card">
          <span className="knowledge-label">Last sync</span>
          <strong>{formatTime(data?.lastSync ?? null)}</strong>
          <span className="knowledge-note">
            {data?.browserCache ? 'Cached in this browser for quick status.' : 'Local disk store.'}
          </span>
        </article>
        <article className="knowledge-card">
          <span className="knowledge-label">NotBot Cloud</span>
          <strong className="knowledge-cloud">
            Cloud sync <UpcomingCloudBadge />
          </strong>
          <span className="knowledge-note">Cloud stays off. Local Knowledge works now.</span>
        </article>
      </section>

      <section className="knowledge-storage" aria-label="Local storage">
        <div>
          <span className="knowledge-label">On-disk index</span>
          <code>.local/{data?.storagePath ?? 'knowledge/'}</code>
        </div>
        <div>
          <span className="knowledge-label">Local vectors</span>
          <code>{data?.vectorDimensions ?? 64} dimensions</code>
        </div>
        <div>
          <span className="knowledge-label">Tabs</span>
          <span>Shared through the local server and refreshed across open tabs.</span>
        </div>
      </section>

      <section className="knowledge-search-section" aria-labelledby="knowledge-search-title">
        <form className="knowledge-search" role="search" onSubmit={(event) => void search(event)}>
          <label id="knowledge-search-title" htmlFor="knowledge-query">
            Search local knowledge
          </label>
          <div className="knowledge-search-row">
            <span className="knowledge-search-icon" aria-hidden="true">
              <Search size={16} />
            </span>
            <Input
              id="knowledge-query"
              name="q"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search chats, files, memories and tools"
              autoComplete="off"
            />
            <Button type="submit" disabled={searching || !query.trim()}>
              {searching ? 'Searching…' : 'Search'}
            </Button>
          </div>
        </form>
        {results !== null && (
          <p className="knowledge-search-meta">
            {results.length} local results for “{searched}”
            <button
              type="button"
              className="knowledge-link"
              onClick={() => {
                setResults(null);
                setSearched('');
              }}
            >
              Clear
            </button>
          </p>
        )}
      </section>

      <section className="knowledge-list-section" aria-labelledby="knowledge-list-title">
        <h2 id="knowledge-list-title">{results !== null ? 'Search results' : 'Recent local items'}</h2>
        {previews.length ? (
          <ul className="knowledge-list">
            {previews.map((item) => (
              <li key={item.id} className="knowledge-item">
                <span className="knowledge-kind" data-kind={item.kind}>
                  {kindLabels[item.kind]}
                </span>
                <div className="knowledge-item-copy">
                  <strong>{item.title}</strong>
                  <p>{item.snippet}</p>
                </div>
                <time dateTime={item.updatedAt}>{formatTime(item.updatedAt)}</time>
              </li>
            ))}
          </ul>
        ) : (
          <p className="knowledge-empty">
            {results !== null
              ? 'No local matches. Try a different word.'
              : 'No local items yet. Chats, uploads, memories and connected tools appear here.'}
          </p>
        )}
      </section>
    </div>
  );
}
