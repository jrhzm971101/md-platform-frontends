/**
 * 左侧会话项的状态投影。
 *
 * 运行状态来自后端最新 run；未读红点不是“最近一次失败”，而是“这次完成后用户还没看过”。
 * 页面只保存 seenAt 时间戳，不复制业务状态，刷新后也能恢复未读判断。
 */

export type SessionIndicator = 'running' | 'done' | 'idle';

export interface SessionActivity {
  lastMs: number;
  latestStatus?: string | null;
  latestEndedAtMs?: number | null;
}

export function isRunningStatus(status: string | null | undefined): boolean {
  return (status ?? '').trim().toLowerCase() === 'running';
}

export function isTerminalStatus(status: string | null | undefined): boolean {
  const value = (status ?? '').trim().toLowerCase();
  return value === 'success'
    || value === 'failed'
    || value === 'cancelled'
    || value === 'timeout'
    || value === 'rejected';
}

/** 首次看到某条会话时的已读基线：历史完成项不该在升级后集体冒红点。 */
export function baselineSeenAt(row: SessionActivity): number {
  return isTerminalStatus(row.latestStatus) && typeof row.latestEndedAtMs === 'number'
    ? row.latestEndedAtMs
    : row.lastMs;
}

export function sessionIndicator(
  row: SessionActivity,
  activeRunning: boolean,
  seenAt: number | null | undefined,
): SessionIndicator {
  if (activeRunning || isRunningStatus(row.latestStatus)) return 'running';
  if (
    isTerminalStatus(row.latestStatus)
    && typeof row.latestEndedAtMs === 'number'
    && typeof seenAt === 'number'
    && row.latestEndedAtMs > seenAt
  ) {
    return 'done';
  }
  return 'idle';
}
