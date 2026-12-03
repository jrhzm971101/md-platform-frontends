import { describe, expect, it } from 'vitest';
import {
  ellipsizeMiddle,
  formatCount,
  formatDate,
  formatDateTime,
  formatMetricValue,
  formatRelative,
  formatSilence,
} from './format';

describe('formatCount', () => {
  it('万元以内按千分位展示', () => {
    expect(formatCount(9999)).toBe('9,999');
    expect(formatCount(0)).toBe('0');
  });

  it('按 万 / M / 亿 逐级收敛，避免表格里出现九位数', () => {
    expect(formatCount(12_345)).toBe('1.2 万');
    expect(formatCount(2_310_000)).toBe('2.31 M');
    expect(formatCount(356_000_000)).toBe('3.56 亿');
  });

  it('负数走绝对值分档，符号保留', () => {
    expect(formatCount(-12_345)).toBe('-1.2 万');
  });

  it('空值给破折号而不是 0 —— 0 是一个真实数值，缺数据不是', () => {
    expect(formatCount(null)).toBe('—');
    expect(formatCount(undefined)).toBe('—');
  });
});

describe('formatMetricValue', () => {
  it('百分比保留一位小数', () => {
    expect(formatMetricValue(45.83, '%')).toBe('45.8%');
  });

  it('状态型指标原样输出，不做数值格式化', () => {
    expect(formatMetricValue('MISSING', '')).toBe('MISSING');
  });

  it('其余单位走 formatCount', () => {
    expect(formatMetricValue(2_310_000, '元')).toBe('2.31 M');
  });

  it('空字符串与 null 都是缺值', () => {
    expect(formatMetricValue('', '%')).toBe('—');
    expect(formatMetricValue(null, '%')).toBe('—');
  });
});

describe('formatDateTime / formatDate', () => {
  const iso = '2026-09-21T08:05:00+08:00';

  it('补零到分钟', () => {
    expect(formatDateTime(iso)).toMatch(/^2026-09-21 0?8:05$/);
  });

  it('formatDate 只要日期，用于列宽紧张的表格', () => {
    expect(formatDate(iso)).toBe('2026-09-21');
  });

  it('非法输入不抛错，统一给破折号', () => {
    expect(formatDateTime('not-a-date')).toBe('—');
    expect(formatDate(null)).toBe('—');
  });
});

describe('formatRelative', () => {
  const now = Date.parse('2026-09-21T12:00:00+08:00');

  it('一分钟内算刚刚', () => {
    expect(formatRelative(now - 30_000, now)).toBe('刚刚');
  });

  it('分钟 / 小时 / 天逐级递进', () => {
    expect(formatRelative(now - 5 * 60_000, now)).toBe('5 分钟前');
    expect(formatRelative(now - 3 * 3_600_000, now)).toBe('3 小时前');
    expect(formatRelative(now - 4 * 86_400_000, now)).toBe('4 天前');
  });

  it('昨天单独说「昨天」，比「1 天前」更像人话', () => {
    expect(formatRelative(now - 86_400_000 - 60_000, now)).toBe('昨天');
  });

  it('超过 30 天回落到绝对日期', () => {
    expect(formatRelative(now - 60 * 86_400_000, now)).toBe('2026-07-23');
  });

  it('未来时间不显示成负数', () => {
    expect(formatRelative(now + 60_000, now)).toBe('刚刚');
  });

  it('null 给破折号', () => {
    expect(formatRelative(null, now)).toBe('—');
  });
});

describe('formatSilence', () => {
  it('0 显示为「不静默」而不是「0 分钟」—— 前者是明确的产品状态', () => {
    expect(formatSilence(0)).toBe('不静默');
  });

  it('整小时不带分钟', () => {
    expect(formatSilence(60)).toBe('1 小时');
    expect(formatSilence(120)).toBe('2 小时');
  });

  it('不足一小时按分钟，跨小时的补分钟', () => {
    expect(formatSilence(30)).toBe('30 分钟');
    expect(formatSilence(90)).toBe('1 小时 30 分');
  });

  it('1440 分钟仍按小时表达，不换算成天', () => {
    expect(formatSilence(1440)).toBe('24 小时');
  });
});

describe('ellipsizeMiddle', () => {
  it('长 ID 折中省略，首尾都保留', () => {
    expect(ellipsizeMiddle('wo7U1abcdefgrqlw')).toBe('wo7U1…rqlw');
  });

  it('短于阈值时原样返回', () => {
    expect(ellipsizeMiddle('abcdefgh')).toBe('abcdefgh');
  });

  it('自定义首尾长度', () => {
    expect(ellipsizeMiddle('abcdefghijkl', 3, 2)).toBe('abc…kl');
  });
});
