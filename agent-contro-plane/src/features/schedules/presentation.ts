import type {
  AgentSchedule,
  AgentScheduleUpsert,
  ScheduleRunStatus,
  ScheduleState,
} from '@/api/schedules';
import type { BadgeVariant } from '@/components/ui/types';

export const stateText: Record<ScheduleState, string> = {
  DISABLED: '已停用',
  ENABLED: '运行中',
  PAUSED: '已暂停',
  SYNC_ERROR: '同步异常',
};

export const stateTone: Record<ScheduleState, BadgeVariant> = {
  DISABLED: 'off',
  ENABLED: 'ok',
  PAUSED: 'wait',
  SYNC_ERROR: 'err',
};

export const runStatusText: Record<ScheduleRunStatus, string> = {
  RUNNING: '运行中',
  SUCCEEDED: '成功',
  FAILED: '失败',
  SKIPPED: '已跳过',
  TIMEOUT: '超时',
  CANCELLED: '已取消',
  ORPHANED: '执行失联',
};

export const runStatusTone: Record<ScheduleRunStatus, BadgeVariant> = {
  RUNNING: 'hosted',
  SUCCEEDED: 'ok',
  FAILED: 'err',
  SKIPPED: 'wait',
  TIMEOUT: 'err',
  CANCELLED: 'off',
  ORPHANED: 'err',
};

export function scheduleTriggerText(row: AgentSchedule): string {
  if (row.scheduleMode === 'CRON') return row.cronExpression || '未配置 Cron';
  const ms = row.scheduleMode === 'FIXED_RATE' ? row.fixedRateMs : row.fixedDelayMs;
  const label = row.scheduleMode === 'FIXED_RATE' ? '每' : '结束后';
  return `${label} ${formatInterval(ms)}`;
}

export function toSchedulePayload(input: {
  displayName: string;
  description: string;
  agentName: string;
  inputMode: 'PROMPT' | 'TEXT';
  promptKey: string;
  taskText: string;
  scheduleMode: AgentSchedule['scheduleMode'];
  cronExpression: string;
  fixedIntervalSeconds: number;
  zoneId: string;
  misfirePolicy: AgentSchedule['misfirePolicy'];
  concurrencyPolicy: AgentSchedule['concurrencyPolicy'];
  sessionPolicy: AgentSchedule['sessionPolicy'];
  runTimeoutMinutes: number;
}): AgentScheduleUpsert {
  return {
    displayName: input.displayName.trim(),
    description: input.description.trim() || null,
    agentName: input.agentName.trim(),
    promptKey: input.inputMode === 'PROMPT' ? input.promptKey.trim() || null : null,
    taskText: input.inputMode === 'TEXT' ? input.taskText.trim() || null : null,
    scheduleMode: input.scheduleMode,
    cronExpression: input.scheduleMode === 'CRON' ? input.cronExpression.trim() : null,
    fixedRateMs: input.scheduleMode === 'FIXED_RATE'
      ? Math.max(1, input.fixedIntervalSeconds) * 1000
      : null,
    fixedDelayMs: input.scheduleMode === 'FIXED_DELAY'
      ? Math.max(1, input.fixedIntervalSeconds) * 1000
      : null,
    initialDelayMs: 0,
    zoneId: input.zoneId,
    misfirePolicy: input.misfirePolicy,
    concurrencyPolicy: input.concurrencyPolicy,
    sessionPolicy: input.sessionPolicy,
    runTimeoutMs: Math.max(1, input.runTimeoutMinutes) * 60_000,
  };
}

export function formatInterval(value: number | null): string {
  if (!value || value <= 0) return '未配置';
  if (value % 3_600_000 === 0) return `${value / 3_600_000} 小时`;
  if (value % 60_000 === 0) return `${value / 60_000} 分钟`;
  return `${Math.round(value / 1000)} 秒`;
}
