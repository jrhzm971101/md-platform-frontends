import { apiJson, buildUrl } from '@/lib/apiClient';
import type { PageResult } from '@/api/controlplane/types';

export type EvaluationDimension =
  | 'PROMPT'
  | 'TOOL'
  | 'SKILL'
  | 'LONG_TASK'
  | 'RAG_MODEL'
  | 'RAG_AGENT'
  | 'RAG_AGENTIC';

export interface EvaluationCheck {
  type: string;
  dimension: EvaluationDimension;
  label?: string | null;
  veto?: boolean | null;
  config?: Record<string, unknown> | null;
}

export interface EvaluationCase {
  caseId: string;
  caseKey: string;
  name: string;
  dimensions: EvaluationDimension[];
  input: Record<string, unknown>;
  target: Record<string, unknown>;
  expected: Record<string, unknown>;
  checks: EvaluationCheck[];
  tags: string[];
  enabled: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface EvaluationCaseUpsert {
  caseKey?: string;
  name: string;
  dimensions: EvaluationDimension[];
  input: Record<string, unknown>;
  target?: Record<string, unknown>;
  expected?: Record<string, unknown>;
  checks?: EvaluationCheck[];
  tags?: string[];
  enabled?: boolean;
}

export interface EvaluationRun {
  evalRunId: string;
  name: string;
  status: 'PENDING' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED';
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  averageElapsedMs: number;
  p95ElapsedMs: number;
  inputTokens: number;
  outputTokens: number;
  target: Record<string, unknown>;
  judgeModelRef: string | null;
  baselineRunId: string | null;
  startedAtMs: number;
  endedAtMs: number | null;
  errorMessage: string | null;
  createdBy: string;
}

export interface EvaluationCheckResult {
  type: string;
  dimension: EvaluationDimension | null;
  label: string;
  passed: boolean;
  reason: string;
  veto: boolean;
}

export interface EvaluationResult {
  id: number;
  evalRunId: string;
  caseId: string;
  caseKey: string;
  caseName: string;
  dimension: EvaluationDimension;
  dimensions: EvaluationDimension[];
  status: string;
  passed: boolean;
  traceRunId: string | null;
  ragQueryId: string | null;
  answer: string | null;
  evidence: {
    tools?: Array<Record<string, unknown>>;
    skillIds?: string[];
    sources?: Array<Record<string, unknown>>;
    target?: Record<string, unknown>;
    [key: string]: unknown;
  };
  checks: EvaluationCheckResult[];
  judge: Record<string, unknown>;
  elapsedMs: number;
  retrievalElapsedMs: number;
  generationElapsedMs: number;
  inputTokens: number;
  outputTokens: number;
  errorMessage: string | null;
  createdAtMs: number;
}

export interface EvaluationDimensionStat {
  dimension: EvaluationDimension;
  total: number;
  passed: number;
  passRate: number;
  averageElapsedMs: number;
  inputTokens: number;
  outputTokens: number;
}

export interface EvaluationRunDetail {
  run: EvaluationRun;
  dimensions: EvaluationDimensionStat[];
  results: EvaluationResult[];
}

export interface EvaluationSuite {
  suiteId: string;
  suiteKey: string;
  name: string;
  description: string | null;
  version: number;
  enabled: boolean;
  caseIds: string[];
  createdAtMs: number;
  updatedAtMs: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface EvaluationSuiteUpsert {
  suiteKey?: string;
  name: string;
  description?: string | null;
  caseIds: string[];
  enabled?: boolean;
}

export interface EvaluationSuiteImport {
  suiteKey: string;
  name: string;
  description?: string | null;
  caseKeys: string[];
  enabled?: boolean;
}

export interface EvaluationBundleImport {
  cases: EvaluationCaseUpsert[];
  suites: EvaluationSuiteImport[];
}

export interface EvaluationImportSummary {
  caseCount: number;
  suiteCount: number;
  createdCases: number;
  updatedCases: number;
  createdSuites: number;
  updatedSuites: number;
  caseIds: string[];
  suiteIds: string[];
}

export interface EvaluationComparison {
  baseline: EvaluationRun;
  candidate: EvaluationRun;
  passRateDelta: number;
  elapsedMsDelta: number;
  inputTokensDelta: number;
  outputTokensDelta: number;
  dimensions: Array<{
    dimension: EvaluationDimension;
    baselinePassRate: number;
    candidatePassRate: number;
    passRateDelta: number;
    elapsedMsDelta: number;
    inputTokensDelta: number;
    outputTokensDelta: number;
  }>;
}

const enc = encodeURIComponent;

export const listEvaluationCases = (query: {
  keyword?: string;
  dimension?: string;
  page?: number;
  size?: number;
} = {}) => apiJson<PageResult<EvaluationCase>>(buildUrl('/api/evaluations/cases', query));

export const createEvaluationCase = (request: EvaluationCaseUpsert) =>
  apiJson<EvaluationCase>('/api/evaluations/cases', {
    method: 'POST',
    body: JSON.stringify(request),
  });

export const updateEvaluationCase = (caseId: string, request: EvaluationCaseUpsert) =>
  apiJson<EvaluationCase>(`/api/evaluations/cases/${enc(caseId)}`, {
    method: 'PUT',
    body: JSON.stringify(request),
  });

export const deleteEvaluationCase = (caseId: string) =>
  apiJson<{ deleted: string }>(`/api/evaluations/cases/${enc(caseId)}`, {
    method: 'DELETE',
  });

export const importEvaluationBundle = (bundle: EvaluationBundleImport) =>
  apiJson<EvaluationImportSummary>('/api/evaluations/import', {
    method: 'POST',
    body: JSON.stringify(bundle),
  });

export const listEvaluationRuns = (query: { page?: number; size?: number } = {}) =>
  apiJson<PageResult<EvaluationRun>>(buildUrl('/api/evaluations/runs', query));

export const createEvaluationRun = (request: {
  name?: string;
  caseIds: string[];
  target: Record<string, unknown>;
  judgeModelRef?: string | null;
  baselineRunId?: string | null;
  suiteId?: string | null;
}) =>
  apiJson<EvaluationRun>('/api/evaluations/runs', {
    method: 'POST',
    body: JSON.stringify(request),
  });

export const getEvaluationRun = (evalRunId: string) =>
  apiJson<EvaluationRunDetail>(`/api/evaluations/runs/${enc(evalRunId)}`);

export const cancelEvaluationRun = (evalRunId: string) =>
  apiJson<EvaluationRun>(`/api/evaluations/runs/${enc(evalRunId)}/cancel`, {
    method: 'POST',
  });

export const compareEvaluationRuns = (evalRunId: string, baselineRunId: string) =>
  apiJson<EvaluationComparison>(
    buildUrl(`/api/evaluations/runs/${enc(evalRunId)}/compare`, { baselineRunId }),
  );

export const listEvaluationSuites = (query: {
  keyword?: string;
  page?: number;
  size?: number;
} = {}) => apiJson<PageResult<EvaluationSuite>>(
  buildUrl('/api/evaluations/suites', query),
);

export const createEvaluationSuite = (request: EvaluationSuiteUpsert) =>
  apiJson<EvaluationSuite>('/api/evaluations/suites', {
    method: 'POST',
    body: JSON.stringify(request),
  });

export const updateEvaluationSuite = (
  suiteId: string,
  request: EvaluationSuiteUpsert,
) => apiJson<EvaluationSuite>(`/api/evaluations/suites/${enc(suiteId)}`, {
  method: 'PUT',
  body: JSON.stringify(request),
});

export const deleteEvaluationSuite = (suiteId: string) =>
  apiJson<{ deleted: string }>(`/api/evaluations/suites/${enc(suiteId)}`, {
    method: 'DELETE',
  });

export const runEvaluationSuite = (suiteId: string) =>
  apiJson<EvaluationRun>(`/api/evaluations/suites/${enc(suiteId)}/run`, {
    method: 'POST',
  });
