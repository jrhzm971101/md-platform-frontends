import { apiJson, buildUrl } from '@/lib/apiClient';
import { alerts, buildMonitor } from './mock/dataset';
import { USE_MOCK, mockResolve } from './mock/runtime';
import type { AlertEvent, MonitorPayload } from './types';

export async function fetchMonitor(project: string): Promise<MonitorPayload> {
  if (USE_MOCK) return mockResolve(buildMonitor(project));
  return apiJson<MonitorPayload>(buildUrl('/api/monitor', { project }));
}

export async function fetchAlerts(project: string): Promise<AlertEvent[]> {
  if (USE_MOCK) {
    const list = alerts
      .filter((item) => item.project === project)
      .sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
    return mockResolve(list);
  }
  return apiJson<AlertEvent[]>(buildUrl('/api/alerts', { project }));
}

/** 清除告警：需要写处置结论，空结论会被后端拒绝，这里也挡一道。 */
export async function closeAlert(id: number, resolution: string, operator: string): Promise<AlertEvent> {
  if (USE_MOCK) {
    const alert = alerts.find((item) => item.id === id);
    if (!alert) throw new Error(`mock 数据里没有告警 #${id}`);
    if (!resolution.trim()) throw new Error('处置结论不能为空');
    alert.status = 'CLOSED';
    alert.resolution = resolution.trim();
    alert.resolvedBy = operator;
    alert.resolvedAt = new Date().toISOString();
    return mockResolve(alert, 400);
  }
  return apiJson<AlertEvent>(buildUrl(`/api/alerts/${id}/close`), {
    method: 'POST',
    body: JSON.stringify({ resolution, operator }),
  });
}

/** 屏蔽告警：默认屏蔽 60 分钟，到期自动恢复成 ACTIVE。 */
export async function muteAlert(id: number, minutes: number): Promise<AlertEvent> {
  if (USE_MOCK) {
    const alert = alerts.find((item) => item.id === id);
    if (!alert) throw new Error(`mock 数据里没有告警 #${id}`);
    alert.status = 'MUTED';
    alert.mutedUntil = new Date(Date.now() + minutes * 60_000).toISOString();
    return mockResolve(alert, 300);
  }
  return apiJson<AlertEvent>(buildUrl(`/api/alerts/${id}/mute`), {
    method: 'POST',
    body: JSON.stringify({ minutes }),
  });
}

export async function batchCloseAlerts(ids: number[], operator: string): Promise<number> {
  if (USE_MOCK) {
    let count = 0;
    for (const id of ids) {
      const alert = alerts.find((item) => item.id === id);
      if (!alert || alert.status === 'CLOSED') continue;
      alert.status = 'CLOSED';
      alert.resolution = '批量清除';
      alert.resolvedBy = operator;
      alert.resolvedAt = new Date().toISOString();
      count += 1;
    }
    return mockResolve(count, 500);
  }
  return apiJson<number>(buildUrl('/api/alerts/batch-close'), {
    method: 'POST',
    body: JSON.stringify({ ids, operator }),
  });
}
