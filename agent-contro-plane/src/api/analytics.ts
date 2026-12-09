import { apiJson, buildUrl } from '@/lib/apiClient';

export interface AnalyticsPeriod {
  fromMs: number;
  toMs: number;
  bucketMs: number;
}

export interface AnalyticsSummary {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  errors: number;
  errorRate: number;
  currentRpm: number;
  currentTpm: number;
  activeAgents: number;
  estimatedCost: number;
}

export interface AnalyticsSeriesPoint {
  bucketStartMs: number;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  errors: number;
}

export interface ModelUsageRow {
  modelKey: string | null;
  displayName: string;
  provider: string | null;
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cachedTokens: number;
  totalTokens: number;
  errors: number;
  averageLatencyMs: number;
  estimatedCost: number;
}

export interface DimensionUsageRow {
  key: string;
  label: string;
  requests: number;
  totalTokens: number;
  errors: number;
}

export interface ToolUsageRow {
  name: string;
  category: string;
  resourceName: string | null;
  calls: number;
  errors: number;
  averageDurationMs: number;
  lastCalledAtMs: number;
}

export interface ResourceUsageRow {
  resourceType: string;
  agentName: string;
  resourceName: string;
  loads: number;
  calls: number;
  lastUsedAtMs: number;
}

export interface QuotaRow {
  modelKey: string;
  displayName: string;
  provider: string | null;
  quotaGroup: string | null;
  rpmLimit: number | null;
  tpmLimit: number | null;
  inputPricePerMillion: number | null;
  outputPricePerMillion: number | null;
  cachedInputPricePerMillion: number | null;
  currency: string;
  warningPercent: number;
  enabled: boolean;
  currentRpm: number;
  currentTpm: number;
  todayTokens: number;
  todayCost: number;
  alertLevel: string;
}

export interface AnalyticsDashboard {
  period: AnalyticsPeriod;
  summary: AnalyticsSummary;
  series: AnalyticsSeriesPoint[];
  models: ModelUsageRow[];
  agents: DimensionUsageRow[];
  users: DimensionUsageRow[];
  sources: DimensionUsageRow[];
  tools: ToolUsageRow[];
  resources: ResourceUsageRow[];
  quotas: QuotaRow[];
}

export interface AnalyticsQuery {
  from?: number;
  to?: number;
  bucketMinutes?: number;
  provider?: string;
  modelKey?: string;
  agentName?: string;
  userId?: string;
  source?: string;
}

export interface AuditEvent {
  eventId: string;
  requestId: string | null;
  traceId: string | null;
  actor: string;
  resourceType: string;
  resourceKey: string | null;
  action: string;
  httpMethod: string;
  path: string;
  status: string;
  httpStatus: number | null;
  durationMs: number;
  clientIp: string | null;
  detail: string | null;
  occurredAtMs: number;
}

export interface AuditPage {
  items: AuditEvent[];
  total: number;
  page: number;
  size: number;
}

export interface QuotaUpdate {
  quotaGroup: string | null;
  rpmLimit: number | null;
  tpmLimit: number | null;
  inputPricePerMillion: number | null;
  outputPricePerMillion: number | null;
  cachedInputPricePerMillion: number | null;
  currency: string;
  warningPercent: number;
  enabled: boolean;
}

export function fetchAnalyticsDashboard(query: AnalyticsQuery): Promise<AnalyticsDashboard> {
  return apiJson<AnalyticsDashboard>(buildUrl('/api/analytics/dashboard', {
    from: query.from,
    to: query.to,
    bucketMinutes: query.bucketMinutes,
    provider: query.provider,
    modelKey: query.modelKey,
    agentName: query.agentName,
    userId: query.userId,
    source: query.source,
  }));
}

export function fetchAuditPage(params: {
  from?: number;
  to?: number;
  actor?: string;
  resourceType?: string;
  action?: string;
  status?: string;
  page?: number;
  size?: number;
}): Promise<AuditPage> {
  return apiJson<AuditPage>(buildUrl('/api/analytics/audit', params));
}

export function updateModelQuota(modelKey: string, body: QuotaUpdate): Promise<QuotaRow> {
  return apiJson<QuotaRow>(`/api/analytics/quotas/${encodeURIComponent(modelKey)}`, {
    method: 'PUT',
    body: JSON.stringify(body),
  });
}
