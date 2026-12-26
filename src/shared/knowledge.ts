export const localKnowledgeKinds = ['chat', 'file', 'memory', 'bot', 'tool'] as const;
export type LocalKnowledgeKind = (typeof localKnowledgeKinds)[number];

export interface LocalKnowledgeCounts {
  chat: number;
  file: number;
  memory: number;
  bot: number;
  tool: number;
}

export interface LocalKnowledgePreview {
  id: string;
  kind: LocalKnowledgeKind;
  title: string;
  snippet: string;
  updatedAt: string;
}

export interface LocalKnowledgeStatus {
  mode: 'local';
  localOnly: true;
  cloud: 'upcoming';
  indexedItems: number;
  counts: LocalKnowledgeCounts;
  lastSync: string | null;
  vectorDimensions: number;
  storagePath: string;
  browserCache: boolean;
}

export interface LocalKnowledgeResponse extends LocalKnowledgeStatus {
  recent: LocalKnowledgePreview[];
}

export interface LocalKnowledgeEntry {
  id: string;
  kind: LocalKnowledgeKind;
  title: string;
  text: string;
  updatedAt: string;
}

export interface LocalKnowledgeSearchResult extends LocalKnowledgePreview {
  score: number;
}

export interface LocalKnowledgeSearchResponse {
  query: string;
  results: LocalKnowledgeSearchResult[];
}

export interface LocalKnowledgeBackup {
  format: 'notbot-local-knowledge';
  version: 1;
  exportedAt: string;
  ownerId: string;
  status: LocalKnowledgeStatus;
  entries: LocalKnowledgeEntry[];
}
