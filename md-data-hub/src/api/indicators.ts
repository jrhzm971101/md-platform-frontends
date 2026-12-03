import { apiJson, buildUrl } from '@/lib/apiClient';
import { buildIndicatorDetail, indicators } from './mock/dataset';
import { USE_MOCK, mockNotFound, mockResolve } from './mock/runtime';
import type { IndicatorDetail, IndicatorSummary } from './types';

export async function fetchIndicators(project: string): Promise<IndicatorSummary[]> {
  if (USE_MOCK) return mockResolve(indicators.filter((item) => item.project === project));
  return apiJson<IndicatorSummary[]>(buildUrl('/api/indicators', { project }));
}

export async function fetchIndicator(id: number): Promise<IndicatorDetail> {
  if (USE_MOCK) {
    const detail = buildIndicatorDetail(id);
    if (!detail) return mockNotFound(`指标 #${id}`);
    return mockResolve(detail);
  }
  return apiJson<IndicatorDetail>(buildUrl(`/api/indicators/${id}`));
}

export async function checkIndicatorConnection(id: number): Promise<{ ok: boolean; note: string }> {
  if (USE_MOCK) {
    const detail = buildIndicatorDetail(id);
    if (!detail) return mockNotFound(`指标 #${id}`);
    return mockResolve(detail.lastCheck, 900);
  }
  return apiJson<{ ok: boolean; note: string }>(
    buildUrl(`/api/indicators/${id}/check`),
    { method: 'POST' },
  );
}

export interface IndicatorInput {
  name: string;
  desc: string;
  type: IndicatorSummary['type'];
  granularity: IndicatorSummary['granularity'];
  project: string;
  table: string;
  sql: string;
  unit: string;
  owner: string;
  tags: string[];
}

export async function createIndicator(input: IndicatorInput): Promise<IndicatorSummary> {
  if (USE_MOCK) {
    // mock 下不落库：新增的指标只存在于本次会话的返回里，刷新即消失。
    // 这样做的目的是让「新建」流程可以完整点通，又不会污染种子数据。
    const created: IndicatorSummary = {
      id: Math.max(...indicators.map((item) => item.id)) + 1,
      ...input,
      freq: input.granularity === 'DAILY' ? '每日08:00' : input.granularity === 'HOURLY' ? '每小时' : '实时',
      status: 'PAUSED',
      baseValue: '-',
      visibility: 'DRAFT',
      ruleCount: 0,
      updatedAt: new Date().toISOString(),
    };
    indicators.push(created);
    return mockResolve(created, 400);
  }
  return apiJson<IndicatorSummary>(buildUrl('/api/indicators'), {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

/** 编辑指标。被启用规则引用时，改口径字段会被后端拒绝（409）。 */
export async function updateIndicator(id: number, input: IndicatorInput): Promise<IndicatorSummary> {
  if (USE_MOCK) {
    const index = indicators.findIndex((item) => item.id === id);
    if (index < 0) return mockNotFound(`指标 #${id}`);
    // mock 下不允许改编码/状态这类由后端定的字段，只覆盖用户能编辑的部分。
    const updated: IndicatorSummary = {
      ...indicators[index],
      ...input,
      updatedAt: new Date().toISOString(),
    };
    indicators[index] = updated;
    return mockResolve(updated, 400);
  }
  return apiJson<IndicatorSummary>(buildUrl(`/api/indicators/${id}`), {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}
export async function deleteIndicator(id: number): Promise<void> {
  if (USE_MOCK) {
    const index = indicators.findIndex((item) => item.id === id);
    if (index < 0) return mockNotFound(`指标 #${id}`);
    indicators.splice(index, 1);
    return mockResolve(undefined, 300);
  }
  return apiJson<void>(buildUrl(`/api/indicators/${id}`), { method: 'DELETE' });
}
