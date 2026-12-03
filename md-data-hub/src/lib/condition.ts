/*
 * 告警条件的展示层格式化。
 *
 * 放在 lib 而不是 api/mock：这是「怎么把条件读成人话」的展示规则，
 * 真实后端返回的 Rule 也要用同一套渲染。放进 mock 目录会让页面
 * 为了格式化而 import mock 数据，联调切到真后端时就会连 mock 一起打进包里。
 */
import type { ConditionGroups, RuleCondition } from '@/api/types';

export const WINDOW_TEXT: Record<RuleCondition['window'], string> = {
  current: '当前值',
  '1D_AVG': '1日均',
  '7D_AVG': '7日均',
};

/** 单条条件：`逾期率DPD30+ >= 5[当前值]` */
export function formatCondition(condition: RuleCondition): string {
  return `${condition.indicatorName} ${condition.op} ${condition.threshold}[${WINDOW_TEXT[condition.window]}]`;
}

/**
 * 整个表达式：外层 OR、内层 AND。
 * 单条条件的组不加括号 —— `(A < 1)` 里的括号不带信息，只增加阅读负担。
 */
export function formatConditionGroups(groups: ConditionGroups): string {
  return groups
    .map((group) => {
      const inner = group.map(formatCondition).join(' AND ');
      return group.length > 1 ? `(${inner})` : inner;
    })
    .join(' OR ');
}

/** 条件里用到的指标名去重，用于卡片上的 chip。 */
export function conditionIndicatorNames(groups: ConditionGroups): string[] {
  return [...new Set(groups.flatMap((group) => group.map((item) => item.indicatorName)))];
}
