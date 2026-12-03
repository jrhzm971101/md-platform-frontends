import { apiJson, buildUrl } from '@/lib/apiClient';
import { analytics } from './mock/dataset';
import { USE_MOCK, mockNotFound, mockResolve } from './mock/runtime';
import type { AnalyticsPayload } from './types';

export type AnalyticsDomain = AnalyticsPayload['domain'];

export async function fetchAnalytics(domain: AnalyticsDomain): Promise<AnalyticsPayload> {
  if (USE_MOCK) {
    const payload = analytics[domain];
    if (!payload) return mockNotFound(`数据中心 ${domain}`);
    return mockResolve(payload);
  }
  return apiJson<AnalyticsPayload>(buildUrl(`/api/analytics/${domain}`));
}
