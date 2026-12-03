/** 展示层格式化：所有页面的数值 / 时间都走这里，保证口径一致。 */
import type { AlertLevel, Granularity, IndicatorType } from '@/api/types';

/** 大数字按 k / M / 亿 收敛，避免表格里出现 356000000 这种读不出来的数。 */
export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—';
  const abs = Math.abs(value);
  if (abs < 10_000) return value.toLocaleString('en-US');
  if (abs < 1_000_000) return `${(value / 10_000).toFixed(1)} 万`;
  if (abs < 100_000_000) return `${(value / 1_000_000).toFixed(2)} M`;
  return `${(value / 100_000_000).toFixed(2)} 亿`;
}

/** 指标当前值：百分比保留一位、金额走 formatCount、枚举原样输出。 */
export function formatMetricValue(value: number | string | null | undefined, unit: string): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'string') return value;
  if (unit === '%') return `${value.toFixed(1)}%`;
  return formatCount(value);
}

export function formatDateTime(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined) return '—';
  const time = typeof iso === 'number' ? iso : Date.parse(iso);
  if (Number.isNaN(time)) return '—';
  const d = new Date(time);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * 只要日期不要时刻。
 * 列宽紧的表格（创建时间、最近登录）用这个 —— 带上时分秒会换行，
 * 而行高被撑破的表格比少一个时刻更难扫。
 */
export function formatDate(iso: string | number | null | undefined): string {
  if (iso === null || iso === undefined) return '—';
  const time = typeof iso === 'number' ? iso : Date.parse(iso);
  if (Number.isNaN(time)) return '—';
  const d = new Date(time);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 相对时间：告警列表里 90% 的时间列都用这个，比绝对时间更有信息量。 */
export function formatRelative(iso: string | number | null | undefined, now = Date.now()): string {
  if (iso === null || iso === undefined) return '—';
  const time = typeof iso === 'number' ? iso : Date.parse(iso);
  if (Number.isNaN(time)) return '—';
  const diff = now - time;
  if (diff < 0) return '刚刚';
  const seconds = Math.floor(diff / 1000);
  if (seconds < 60) return '刚刚';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  if (days === 1) return '昨天';
  if (days < 30) return `${days} 天前`;
  // 走 formatDate 而不是 toISOString：后者给的是 UTC 日期，
  // 东八区凌晨生成的记录会被显示成前一天。
  return formatDate(time);
}

/**
 * 静默期时长（分钟）转文案。
 * 0 必须显示成「不静默」而不是「0 分钟」——前者是一个明确的产品状态，
 * 后者看起来像配置没填完。
 */
export function formatSilence(minutes: number): string {
  if (!minutes) return '不静默';
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

/** 长 ID 折叠成 wo7U1…rqlw 形式，表格里保持单行可读。 */
export function ellipsizeMiddle(value: string, head = 5, tail = 4): string {
  if (value.length <= head + tail + 1) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export const LEVEL_TEXT: Record<AlertLevel, string> = {
  P0: 'P0 · 阻断',
  P1: 'P1 · 严重',
  P2: 'P2 · 警告',
  P3: 'P3 · 提示',
};

export const TYPE_TEXT: Record<IndicatorType, string> = {
  NUMERIC: '数值',
  STATE: '状态',
  STATISTICAL: '统计',
};

export const GRANULARITY_TEXT: Record<Granularity, string> = {
  REALTIME: '实时',
  HOURLY: '小时级',
  DAILY: '日级',
};
