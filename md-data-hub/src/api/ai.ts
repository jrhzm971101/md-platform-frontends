import { apiJson, buildUrl } from '@/lib/apiClient';
import { buildAiAnalysis } from './mock/dataset';
import { USE_MOCK, mockNotFound, mockResolve } from './mock/runtime';
import type { AiAnalysis } from './types';

/**
 * 取一次告警的归因分析结果。
 *
 * 这个接口是「按告警取分析」而不是「提交一个分析任务再轮询」：
 * 归因结论是随告警一起落库的产物，前端只负责展示。
 * 真正需要长耗时的场景（全量回溯归因）才值得引入任务 + 轮询，这里不需要。
 */
export async function fetchAiAnalysis(alertId: number): Promise<AiAnalysis> {
  if (USE_MOCK) {
    const analysis = buildAiAnalysis(alertId);
    if (!analysis) return mockNotFound(`告警 #${alertId} 的归因分析`);
    return mockResolve(analysis, 600);
  }
  return apiJson<AiAnalysis>(buildUrl(`/api/ai/analysis/${alertId}`));
}

/**
 * 把自然语言告警需求解析成规则草稿（新建规则向导的「AI 智能填充」）。
 *
 * 故意只返回草稿、由用户确认后保存：大模型解析出的阈值可能把「90%」
 * 理解成 90 或 0.9，直接落库会生成一条永远触发或永远不触发的死规则。
 */
export async function parseRuleDraft(
  text: string,
): Promise<{ name: string; desc: string; level: 'P0' | 'P1' | 'P2' | 'P3'; cycle: string }> {
  if (USE_MOCK) {
    const trimmed = text.trim();
    if (!trimmed) throw new Error('请先描述告警需求');
    const level = /P0|紧急|阻断|立刻|立即/i.test(trimmed)
      ? 'P0'
      : /P1|严重/.test(trimmed)
        ? 'P1'
        : /P3|观察|提示/.test(trimmed)
          ? 'P3'
          : 'P2';
    const cycle = /实时|分钟|15/.test(trimmed) ? '15min' : /小时|hourly/i.test(trimmed) ? '1H' : '1D';
    return mockResolve(
      {
        name: `【${level}】${trimmed.slice(0, 18)}`,
        desc: `AI 解析：${trimmed.slice(0, 60)}。请人工核对指标与阈值后再保存。`,
        level,
        cycle,
      },
      900,
    );
  }
  return apiJson<{ name: string; desc: string; level: 'P0' | 'P1' | 'P2' | 'P3'; cycle: string }>(
    buildUrl('/api/ai/parse-rule'),
    { method: 'POST', body: JSON.stringify({ text }) },
  );
}
