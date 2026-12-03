import { apiJson, buildUrl } from '@/lib/apiClient';
import { rules } from './mock/dataset';
import { USE_MOCK, mockResolve } from './mock/runtime';
import type { Rule, RuleCondition } from './types';

export async function fetchRules(project: string): Promise<Rule[]> {
  if (USE_MOCK) return mockResolve(rules.filter((item) => item.project === project));
  return apiJson<Rule[]>(buildUrl('/api/rules', { project }));
}

export interface RuleInput {
  name: string;
  desc: string;
  project: string;
  level: Rule['level'];
  cycle: string;
  groups: RuleCondition[][];
  hitTimes: number;
  cumulativeHit: number;
  receivers: string[];
  channels: Rule['channels'];
  silence: number;
}

export async function createRule(input: RuleInput): Promise<Rule> {
  if (USE_MOCK) {
    assertConditions(input.groups);
    const created: Rule = {
      id: Math.max(...rules.map((item) => item.id)) + 1,
      ...input,
      enabled: true,
      lastTriggerAt: null,
      updatedAt: new Date().toISOString(),
    };
    rules.push(created);
    return mockResolve(created, 400);
  }
  return apiJson<Rule>(buildUrl('/api/rules'), { method: 'POST', body: JSON.stringify(input) });
}

export async function updateRule(id: number, input: RuleInput): Promise<Rule> {
  if (USE_MOCK) {
    const rule = rules.find((item) => item.id === id);
    if (!rule) throw new Error(`mock 数据里没有规则 #${id}`);
    assertConditions(input.groups);
    Object.assign(rule, input, { updatedAt: new Date().toISOString() });
    return mockResolve(rule, 400);
  }
  return apiJson<Rule>(buildUrl(`/api/rules/${id}`), {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function toggleRule(id: number, enabled: boolean): Promise<Rule> {
  if (USE_MOCK) {
    const rule = rules.find((item) => item.id === id);
    if (!rule) throw new Error(`mock 数据里没有规则 #${id}`);
    rule.enabled = enabled;
    rule.updatedAt = new Date().toISOString();
    return mockResolve(rule, 200);
  }
  return apiJson<Rule>(buildUrl(`/api/rules/${id}/enabled`), {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  });
}

export async function deleteRule(id: number): Promise<void> {
  if (USE_MOCK) {
    const index = rules.findIndex((item) => item.id === id);
    if (index < 0) throw new Error(`mock 数据里没有规则 #${id}`);
    rules.splice(index, 1);
    return mockResolve(undefined, 300);
  }
  return apiJson<void>(buildUrl(`/api/rules/${id}`), { method: 'DELETE' });
}

/**
 * 规则校验：空条件组是能通过前端表单、但会让后端评估器直接抛错的一种输入。
 * 放在 api 层而不是页面里，是因为向导的四步里只有最后一步能拿到完整数据，
 * 校验必须发生在真正提交的位置才拦得住。
 */
function assertConditions(groups: RuleCondition[][]): void {
  const usable = groups.filter((group) => group.length > 0);
  if (usable.length === 0) throw new Error('至少需要一个告警条件');
  for (const group of usable) {
    for (const condition of group) {
      if (!condition.indicatorId) throw new Error('条件里有未选择指标的行');
      if (!condition.threshold.trim()) throw new Error('条件里有未填写阈值的行');
    }
  }
}

/** 规则试跑：用最近一次的真实取值代入条件，返回逐条命中情况。 */
export async function dryRunRule(
  groups: RuleCondition[][],
): Promise<Array<{ condition: RuleCondition; actual: string; hit: boolean }>> {
  if (USE_MOCK) {
    const result = groups.flat().map((condition, index) => {
      const numeric = Number(condition.threshold);
      const actualValue = Number.isFinite(numeric)
        ? String(Number((numeric * (index % 2 === 0 ? 0.82 : 1.34)).toFixed(2)))
        : condition.threshold;
      const hit = index % 2 === 0;
      return { condition, actual: actualValue, hit };
    });
    return mockResolve(result, 700);
  }
  return apiJson<Array<{ condition: RuleCondition; actual: string; hit: boolean }>>(
    buildUrl('/api/rules/dry-run'),
    { method: 'POST', body: JSON.stringify({ groups }) },
  );
}
