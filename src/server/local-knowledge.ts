import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { MemoryView } from '../shared/memory.ts';
import type {
  LocalKnowledgeBackup,
  LocalKnowledgeCounts,
  LocalKnowledgeEntry,
  LocalKnowledgeKind,
  LocalKnowledgePreview,
  LocalKnowledgeResponse,
  LocalKnowledgeSearchResponse,
  LocalKnowledgeSearchResult,
  LocalKnowledgeStatus,
} from '../shared/knowledge.ts';

const dimensions = 64;
const messageLimit = 5000;
const artifactLimit = 2000;
const botLimit = 500;
const toolLimit = 500;
const stopWords = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'by', 'for', 'from', 'has', 'have', 'in', 'is',
  'it', 'of', 'on', 'or', 'that', 'the', 'this', 'to', 'was', 'were', 'with',
]);

interface StoredKnowledge {
  version: 1;
  fingerprint: string;
  ownerId: string;
  updatedAt: string;
  counts: LocalKnowledgeCounts;
  entries: LocalKnowledgeEntry[];
  vectors: Record<string, Record<string, number>>;
}

interface KnowledgeSources {
  pool: Pick<Pool, 'query'>;
  ownerId: string;
  memory?: { view(): Promise<Omit<MemoryView, 'addedSkills'>> };
}

const collapse = (value: string) => value.replace(/\s+/g, ' ').trim();
const boundText = (value: string, limit = 4000) => {
  const text = collapse(value);
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};
const snippet = (value: string, limit = 220) => {
  const text = collapse(value);
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text;
};
const iso = (value: unknown, fallback = new Date(0).toISOString()) => {
  const date = value instanceof Date ? value : new Date(String(value ?? ''));
  return Number.isNaN(date.getTime()) ? fallback : date.toISOString();
};

function tokenize(text: string) {
  return (text.toLowerCase().match(/[\p{L}\p{N}_]+/gu) ?? []).filter(
    (word) => word.length > 1 && !stopWords.has(word),
  );
}

function hashToken(token: string) {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % dimensions;
}

function vectorize(text: string) {
  const values = new Array<number>(dimensions).fill(0);
  for (const token of tokenize(text)) values[hashToken(token)] += 1;
  let norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
  if (!norm) norm = 1;
  const vector: Record<string, number> = {};
  values.forEach((value, bucket) => {
    if (value > 0) vector[String(bucket)] = Number((value / norm).toFixed(5));
  });
  return vector;
}

function cosine(a: Record<string, number>, b: Record<string, number>) {
  let score = 0;
  const [small, large] = Object.keys(a).length < Object.keys(b).length ? [a, b] : [b, a];
  for (const [bucket, value] of Object.entries(small)) {
    const other = large[bucket];
    if (other) score += value * other;
  }
  return score;
}

function emptyCounts(): LocalKnowledgeCounts {
  return { chat: 0, file: 0, memory: 0, bot: 0, tool: 0 };
}

function storageName(ownerId: string) {
  const safe = ownerId.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 24) || 'owner';
  const digest = createHash('sha256').update(ownerId).digest('hex').slice(0, 12);
  return `${safe}-${digest}.json`;
}

async function collectEntries(sources: KnowledgeSources): Promise<LocalKnowledgeEntry[]> {
  const entries: LocalKnowledgeEntry[] = [];
  const messages = await sources.pool.query<{
    id: string;
    role: string;
    text: string;
    display_text: string | null;
    created_at: Date;
  }>(
    `SELECT id, role, text, display_text, created_at FROM messages
     WHERE owner_id=$1 AND hidden_at IS NULL AND btrim(text)<>''
     ORDER BY created_at DESC, id DESC LIMIT $2`,
    [sources.ownerId, messageLimit],
  );
  for (const row of messages.rows) {
    const text = boundText([row.text, row.display_text ?? ''].filter(Boolean).join('\n'));
    if (!text) continue;
    entries.push({
      id: `chat:${row.id}`,
      kind: 'chat',
      title: row.role === 'user' ? 'Chat message from you' : 'Chat reply from NotBot',
      text,
      updatedAt: iso(row.created_at),
    });
  }
  const artifacts = await sources.pool.query<{
    id: string;
    name: string;
    mime_type: string;
    size: number;
    created_at: Date;
  }>(
    `SELECT id, name, mime_type, size, created_at FROM artifacts
     WHERE owner_id=$1 AND deleting_at IS NULL
     ORDER BY created_at DESC, id DESC LIMIT $2`,
    [sources.ownerId, artifactLimit],
  );
  for (const row of artifacts.rows) {
    entries.push({
      id: `file:${row.id}`,
      kind: 'file',
      title: row.name,
      text: boundText(`${row.name} (${row.mime_type}, ${row.size} bytes)`),
      updatedAt: iso(row.created_at),
    });
  }
  const bots = await sources.pool.query<{
    id: string;
    name: string;
    job: string;
    instructions: string;
    updated_at: Date;
  }>(
    `SELECT id, name, job, instructions, updated_at FROM bots
     WHERE owner_id=$1 AND archived_at IS NULL AND retired_at IS NULL
     ORDER BY updated_at DESC, id DESC LIMIT $2`,
    [sources.ownerId, botLimit],
  );
  for (const row of bots.rows) {
    entries.push({
      id: `bot:${row.id}`,
      kind: 'bot',
      title: row.name,
      text: boundText([row.name, row.job, row.instructions].filter(Boolean).join('\n')),
      updatedAt: iso(row.updated_at),
    });
  }
  const tools = await sources.pool.query<{
    slug: string;
    provider_id: string;
    account_name: string | null;
    created_at: Date;
  }>(
    `SELECT slug, provider_id, account_name, created_at FROM app_connections
     WHERE owner_id=$1 AND account_id IS NOT NULL AND NOT revoked AND account_active
     ORDER BY created_at DESC LIMIT $2`,
    [sources.ownerId, toolLimit],
  );
  for (const row of tools.rows) {
    const title = row.account_name ? `${row.slug} (${row.account_name})` : row.slug;
    entries.push({
      id: `tool:${row.provider_id}:${row.slug}:${row.account_name ?? ''}`,
      kind: 'tool',
      title,
      text: boundText(`Connected tool ${row.slug} through ${row.provider_id}${row.account_name ? ` for ${row.account_name}` : ''}`),
      updatedAt: iso(row.created_at),
    });
  }
  if (sources.memory) {
    try {
      const view = await sources.memory.view();
      for (const note of view.notes) {
        entries.push({
          id: `memory:${note.path}`,
          kind: 'memory',
          title: note.path,
          text: boundText(note.text),
          updatedAt: iso(note.updated),
        });
      }
      for (const skill of view.skills) {
        entries.push({
          id: `memory:skill:${skill.name}`,
          kind: 'memory',
          title: `Skill: ${skill.name}`,
          text: boundText([skill.description, skill.body].filter(Boolean).join('\n')),
          updatedAt: iso(skill.updated),
        });
      }
    } catch {
      entries.push({
        id: 'memory:unavailable',
        kind: 'memory',
        title: 'Memory is unavailable',
        text: 'NotBot memory could not be read for the local index.',
        updatedAt: new Date().toISOString(),
      });
    }
  }
  return entries;
}

function preview(entry: LocalKnowledgeEntry): LocalKnowledgePreview {
  return {
    id: entry.id,
    kind: entry.kind,
    title: entry.title,
    snippet: snippet(entry.text),
    updatedAt: entry.updatedAt,
  };
}

export function createLocalKnowledge(sources: KnowledgeSources & { dataRoot: string }) {
  const directory = join(sources.dataRoot, 'knowledge');
  const filename = storageName(sources.ownerId);
  const file = join(directory, filename);
  let cache: StoredKnowledge | undefined;

  async function readStored() {
    if (cache) return cache;
    try {
      const parsed = JSON.parse(await readFile(file, 'utf8')) as StoredKnowledge;
      if (parsed?.version !== 1 || parsed.ownerId !== sources.ownerId) return undefined;
      cache = parsed;
      return parsed;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      return undefined;
    }
  }

  async function save(stored: StoredKnowledge) {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const temporary = `${file}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temporary, JSON.stringify(stored), { mode: 0o600 });
    await rename(temporary, file);
    cache = stored;
  }

  async function sync(force = false): Promise<StoredKnowledge> {
    const entries = await collectEntries(sources);
    const fingerprint = createHash('sha256').update(JSON.stringify(entries)).digest('hex');
    const stored = force ? undefined : await readStored();
    if (stored && stored.fingerprint === fingerprint) return stored;
    const counts = emptyCounts();
    const vectors: Record<string, Record<string, number>> = {};
    for (const entry of entries) {
      counts[entry.kind] += 1;
      vectors[entry.id] = vectorize(`${entry.title}\n${entry.text}`);
    }
    const next: StoredKnowledge = {
      version: 1,
      fingerprint,
      ownerId: sources.ownerId,
      updatedAt: new Date().toISOString(),
      counts,
      entries,
      vectors,
    };
    await save(next);
    return next;
  }

  function statusOf(stored: StoredKnowledge): LocalKnowledgeStatus {
    return {
      mode: 'local',
      localOnly: true,
      cloud: 'upcoming',
      indexedItems: stored.entries.length,
      counts: stored.counts,
      lastSync: stored.updatedAt,
      vectorDimensions: dimensions,
      storagePath: `knowledge/${filename}`,
      browserCache: true,
    };
  }

  function responseOf(stored: StoredKnowledge): LocalKnowledgeResponse {
    const recent = [...stored.entries]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, 12)
      .map(preview);
    return { ...statusOf(stored), recent };
  }

  async function backup(): Promise<LocalKnowledgeBackup> {
    const stored = await sync();
    return {
      format: 'notbot-local-knowledge',
      version: 1,
      exportedAt: new Date().toISOString(),
      ownerId: sources.ownerId,
      status: statusOf(stored),
      entries: stored.entries,
    };
  }

  async function search(query: string): Promise<LocalKnowledgeSearchResponse> {
    const stored = await sync();
    const normalized = query.trim().toLowerCase();
    if (!normalized) return { query, results: [] };
    const queryVector = vectorize(query);
    const terms = [...new Set(tokenize(query))];
    const results: LocalKnowledgeSearchResult[] = [];
    for (const entry of stored.entries) {
      const haystack = `${entry.title}\n${entry.text}`.toLowerCase();
      const exact = haystack.includes(normalized);
      const termHits = terms.filter((term) => haystack.includes(term)).length;
      const score = cosine(queryVector, stored.vectors[entry.id] ?? {}) + (exact ? 0.7 : 0) + termHits * 0.04;
      if (!exact && !termHits && score < 0.05) continue;
      results.push({ ...preview(entry), score: Number(score.toFixed(4)) });
    }
    results.sort((a, b) => b.score - a.score || b.updatedAt.localeCompare(a.updatedAt));
    return { query, results: results.slice(0, 20) };
  }

  function registerRoutes(app: FastifyInstance) {
    app.get('/api/knowledge', async () => responseOf(await sync()));
    app.post('/api/knowledge/reindex', async () => responseOf(await sync(true)));
    app.get('/api/knowledge/search', async (request) => {
      const { q } = z.object({ q: z.string().max(300).default('') }).parse(request.query);
      return search(q);
    });
    app.get('/api/knowledge/export', async (_request, reply) => {
      const data = await backup();
      const stamp = data.exportedAt.slice(0, 10).replaceAll('-', '');
      return reply
        .header('Content-Type', 'application/json; charset=utf-8')
        .header('Cache-Control', 'private, no-store')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Disposition', `attachment; filename="notbot-local-knowledge-${stamp}.json"`)
        .send(JSON.stringify(data, null, 2));
    });
  }

  return { registerRoutes, sync, statusOf, search, backup };
}

export type LocalKnowledgeService = ReturnType<typeof createLocalKnowledge>;
export type { LocalKnowledgeKind };
