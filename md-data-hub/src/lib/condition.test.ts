import { describe, expect, it } from 'vitest';
import {
  conditionIndicatorNames,
  formatCondition,
  formatConditionGroups,
  WINDOW_TEXT,
} from './condition';
import type { ConditionGroups, RuleCondition } from '@/api/types';

const cond = (over: Partial<RuleCondition> = {}): RuleCondition => ({
  indicatorId: 1,
  indicatorName: '注册成功率',
  op: '<',
  threshold: '90',
  window: '1D_AVG',
  ...over,
});

describe('WINDOW_TEXT', () => {
  it('取值窗口三个枚举都有中文，页面上不会漏出英文 key', () => {
    expect(Object.keys(WINDOW_TEXT).sort()).toEqual(['1D_AVG', '7D_AVG', 'current']);
    expect(WINDOW_TEXT['7D_AVG']).toBe('7日均');
  });
});

describe('formatCondition', () => {
  it('拼成「指标 运算符 阈值[窗口]」，中间的空格要留住', () => {
    expect(formatCondition(cond())).toBe('注册成功率 < 90[1日均]');
  });

  it('窗口跟着条件走，不是全局固定', () => {
    expect(formatCondition(cond({ window: 'current' }))).toBe('注册成功率 < 90[当前值]');
    expect(formatCondition(cond({ window: '7D_AVG' }))).toBe('注册成功率 < 90[7日均]');
  });

  it('IN 这类两词运算符原样输出', () => {
    expect(formatCondition(cond({ op: 'NOT IN', threshold: 'ACTIVE,PAUSED' }))).toBe(
      '注册成功率 NOT IN ACTIVE,PAUSED[1日均]',
    );
  });
});

describe('formatConditionGroups', () => {
  it('外层 OR、内层 AND：这是规则表达式的核心语义，不能反', () => {
    const groups: ConditionGroups = [
      [cond({ indicatorName: 'A' }), cond({ indicatorName: 'B' })],
      [cond({ indicatorName: 'C' })],
    ];
    expect(formatConditionGroups(groups)).toBe('(A < 90[1日均] AND B < 90[1日均]) OR C < 90[1日均]');
  });

  it('单条条件的组不加括号 —— 括号不带信息，只增加阅读负担', () => {
    expect(formatConditionGroups([[cond({ indicatorName: 'A' })]])).toBe('A < 90[1日均]');
  });

  it('空条件列表给空串而不是 undefined', () => {
    expect(formatConditionGroups([])).toBe('');
  });
});

describe('conditionIndicatorNames', () => {
  it('跨组去重，重复引用同一个指标只算一次', () => {
    const groups: ConditionGroups = [
      [cond({ indicatorName: 'A' }), cond({ indicatorName: 'B' })],
      [cond({ indicatorName: 'A' })],
    ];
    expect(conditionIndicatorNames(groups)).toEqual(['A', 'B']);
  });

  it('没有任何条件时返回空数组', () => {
    expect(conditionIndicatorNames([])).toEqual([]);
  });
});
