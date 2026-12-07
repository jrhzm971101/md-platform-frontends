import { apiJson, buildUrl } from '@/lib/apiClient';
import type { PageResult } from '@/api/controlplane/types';

export type ScheduleMode = 'CRON' | 'FIXED_RATE' | 'FIXED_DELAY';
export type ScheduleState = 'DISABLED' | 'ENABLED' | 'PAUSED' | 'SYNC_ERROR';
export type ScheduleRunStatus =
  | 'RUNNING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'SKIPPED'
  | 'TIMEOUT'
  | 'CANCELLED'
  | 'ORPHANED';

export interface AgentSchedule {
  scheduleKey: string;
  displayName: string;
  description: string | null;
  agentName: string;
  promptKey: string | null;
  taskText: string | null;
  scheduleMode: ScheduleMode;
  cronExpression: string | null;
  fixedRateMs: number | null;
  fixedDelayMs: number | null;
  initialDelayMs: number | null;
  zoneId: string;
  misfirePolicy: 'DO_NOTHING' | 'FIRE_ONCE';
  concurrencyPolicy: 'SKIP' | 'PARALLEL';
  sessionPolicy: 'PER_RUN' | 'SAME_DAY' | 'STABLE';
  runTimeoutMs: number;
  state: ScheduleState;
  syncError: string | null;
  nextFireAtMs: number | null;
  lastRunAtMs: number | null;
  lastRunStatus: ScheduleRunStatus | null;
  lastScheduleRunId: string | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AgentScheduleUpsert {
  displayName: string;
  description?: string | null;
  agentName: string;
  promptKey?: string | null;
  taskText?: string | null;
  scheduleMode: ScheduleMode;
  cronExpression?: string | null;
  fixedRateMs?: number | null;
  fixedDelayMs?: number | null;
  initialDelayMs?: number | null;
  zoneId: string;
  misfirePolicy: 'DO_NOTHING' | 'FIRE_ONCE';
  concurrencyPolicy: 'SKIP' | 'PARALLEL';
  sessionPolicy: 'PER_RUN' | 'SAME_DAY' | 'STABLE';
  runTimeoutMs: number;
}

export interface AgentScheduleValidation {
  valid: boolean;
  violations: string[];
  nextFireTimesMs: number[];
  normalizedZoneId: string;
}

export interface AgentScheduleRun {
  scheduleRunId: string;
  scheduleKey: string;
  agentName: string;
  traceRunId: string | null;
  triggerType: 'SCHEDULED' | 'MANUAL';
  scheduledFireAtMs: number;
  startedAtMs: number;
  endedAtMs: number | null;
  durationMs: number | null;
  status: ScheduleRunStatus;
  userId: string | null;
  sessionId: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  outputPreview: string | null;
  createdAtMs: number;
}

export interface AgentScheduleRunPage {
  total: number;
  items: AgentScheduleRun[];
}

export type AgentSchedulePage = PageResult<AgentSchedule>;

const enc = encodeURIComponent;

export const listSchedules = (query: {
  keyword?: string;
  state?: string;
  agentName?: string;
  page?: number;
  size?: number;
} = {}) => apiJson<AgentSchedulePage>(buildUrl('/api/schedules', query));

export const getSchedule = (scheduleKey: string) =>
  apiJson<AgentSchedule>(`/api/schedules/${enc(scheduleKey)}`);

export const validateSchedule = (payload: AgentScheduleUpsert) =>
  apiJson<AgentScheduleValidation>('/api/schedules/validate', {
    method: 'POST',
    body: JSON.stringify(payload),
  });

export const createSchedule = (payload: AgentScheduleUpsert) =>
  apiJson<AgentSchedule>('/api/schedules', {
    method: 'POST',
    headers: { 'X-Operator': 'console' },
    body: JSON.stringify(payload),
  });

export const updateSchedule = (scheduleKey: string, payload: AgentScheduleUpsert) =>
  apiJson<AgentSchedule>(`/api/schedules/${enc(scheduleKey)}`, {
    method: 'PUT',
    headers: { 'X-Operator': 'console' },
    body: JSON.stringify(payload),
  });

export const enableSchedule = (scheduleKey: string) =>
  apiJson<AgentSchedule>(`/api/schedules/${enc(scheduleKey)}/enable`, {
    method: 'POST',
    headers: { 'X-Operator': 'console' },
  });

export const pauseSchedule = (scheduleKey: string) =>
  apiJson<AgentSchedule>(`/api/schedules/${enc(scheduleKey)}/pause`, {
    method: 'POST',
    headers: { 'X-Operator': 'console' },
  });

export const resumeSchedule = (scheduleKey: string) =>
  apiJson<AgentSchedule>(`/api/schedules/${enc(scheduleKey)}/resume`, {
    method: 'POST',
    headers: { 'X-Operator': 'console' },
  });

export const disableSchedule = (scheduleKey: string) =>
  apiJson<AgentSchedule>(`/api/schedules/${enc(scheduleKey)}/disable`, {
    method: 'POST',
    headers: { 'X-Operator': 'console' },
  });

export const deleteSchedule = (scheduleKey: string) =>
  apiJson<{ deleted: string }>(`/api/schedules/${enc(scheduleKey)}`, {
    method: 'DELETE',
    headers: { 'X-Operator': 'console' },
  });

export const runScheduleNow = (scheduleKey: string) =>
  apiJson<AgentScheduleRun>(`/api/schedules/${enc(scheduleKey)}/run`, {
    method: 'POST',
    headers: { 'X-Operator': 'console' },
    body: JSON.stringify({}),
  });

export const nextFireTimes = (scheduleKey: string, count = 5) =>
  apiJson<number[]>(buildUrl(`/api/schedules/${enc(scheduleKey)}/next-fire-times`, { count }));

export const listScheduleRuns = (
  scheduleKey: string,
  query: { status?: string; limit?: number; offset?: number } = {},
) => apiJson<AgentScheduleRunPage>(
  buildUrl(`/api/schedules/${enc(scheduleKey)}/runs`, query),
);

export const getScheduleRun = (scheduleRunId: string) =>
  apiJson<AgentScheduleRun>(`/api/schedule-runs/${enc(scheduleRunId)}`);

export const cancelScheduleRun = (scheduleRunId: string) =>
  apiJson<{ cancelRequested: boolean }>(
    `/api/schedule-runs/${enc(scheduleRunId)}/cancel`,
    { method: 'POST', headers: { 'X-Operator': 'console' } },
  );
