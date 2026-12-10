import { apiJson, buildUrl } from '@/lib/apiClient';
import type { PageResult } from '@/api/controlplane/types';

export const KNOWLEDGE_AGENT_ID = 'rag_agent';

export type RagVisibility = 'PUBLIC' | 'PRIVATE';

export interface RagModuleStats {
  indexName: string;
  documentCount: number;
  chunkCount: number;
  documentsByType: Record<string, number>;
  syncRunning: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncMessage: string | null;
}

export interface RagDocument {
  documentId: string;
  title: string;
  summary: string | null;
  sourceFileName: string | null;
  sourceUrl: string | null;
  channel: string | null;
  docType: string | null;
  ownerUserId: string | null;
  visibility: RagVisibility | null;
  spaceKey: string | null;
  spaceName: string | null;
  lastModified: string | null;
  ingestedAt: number | null;
}

export interface RagChunk {
  chunkId: string;
  chunkIndex: number;
  title: string;
  content: string;
}

export interface RagSearchHit {
  chunkId: string;
  documentId: string;
  title: string;
  content: string;
  summary: string | null;
  sourceUrl: string | null;
  channel: string | null;
  docType: string | null;
  spaceKey: string | null;
  score: number;
}

export interface RagIngestionResult {
  success: boolean;
  documentId: string | null;
  sourceName: string | null;
  chunksIndexed: number;
  message: string;
}

export interface WikiSyncStatus {
  running: boolean;
  lastSyncAt: string | null;
  lastSyncStatus: string | null;
  lastSyncMessage: string | null;
}

export interface WikiSyncResult {
  success: boolean;
  syncType: string;
  spacesProcessed: number;
  pagesProcessed: number;
  chunksIndexed: number;
  pagesSkipped: number;
  pagesFailed: number;
  elapsedMs: number;
  message: string;
}

export type RagDocumentPage = PageResult<RagDocument>;

const enc = encodeURIComponent;

export const getRagStats = () => apiJson<RagModuleStats>('/api/rag/stats');

export const listRagDocuments = (query: {
  keyword?: string;
  docType?: string;
  page?: number;
  size?: number;
} = {}) => apiJson<RagDocumentPage>(buildUrl('/api/rag/documents', query));

export const getRagDocument = (documentId: string) =>
  apiJson<RagDocument>(`/api/rag/documents/${enc(documentId)}`);

export const getRagChunks = (documentId: string) =>
  apiJson<RagChunk[]>(`/api/rag/documents/${enc(documentId)}/chunks`);

export const uploadRagDocument = (file: File) => {
  const form = new FormData();
  form.append('file', file);
  return apiJson<RagIngestionResult>('/api/rag/documents/upload', {
    method: 'POST',
    body: form,
  });
};

export const importRagDocument = (location: string) =>
  apiJson<RagIngestionResult>('/api/rag/documents/import', {
    method: 'POST',
    body: JSON.stringify({ location }),
  });

export const deleteRagDocument = (documentId: string) =>
  apiJson<{ deleted: string; message: string }>(
    `/api/rag/documents/${enc(documentId)}`,
    { method: 'DELETE' },
  );

export const searchRag = (query: string, limit = 8) =>
  apiJson<RagSearchHit[]>('/api/rag/search', {
    method: 'POST',
    body: JSON.stringify({ query, limit }),
  });

export const getWikiSyncStatus = () =>
  apiJson<WikiSyncStatus>('/api/rag/wiki/status');

export const triggerWikiSync = (full: boolean) =>
  apiJson<WikiSyncStatus>('/api/rag/wiki/sync', {
    method: 'POST',
    body: JSON.stringify({ full }),
  });
