import { describe, expect, it } from 'vitest';
import {
  baselineSeenAt,
  isRunningStatus,
  sessionIndicator,
} from './sessionIndicators';

describe('会话列表运行状态', () => {
  it('后端最新执行运行中时显示转圈，且优先于完成红点', () => {
    const row = {
      lastMs: 100,
      latestStatus: 'running',
      latestEndedAtMs: 300,
    };
    expect(isRunningStatus(row.latestStatus)).toBe(true);
    expect(sessionIndicator(row, false, 50)).toBe('running');
  });

  it('终态结束时间晚于上次查看时间时显示未读红点', () => {
    const row = {
      lastMs: 100,
      latestStatus: 'success',
      latestEndedAtMs: 500,
    };
    expect(sessionIndicator(row, false, 400)).toBe('done');
    expect(sessionIndicator(row, false, 500)).toBe('idle');
  });

  it('历史终态首次看到的基线是结束时间，不会把所有旧会话标红', () => {
    const row = {
      lastMs: 100,
      latestStatus: 'failed',
      latestEndedAtMs: 500,
    };
    expect(baselineSeenAt(row)).toBe(500);
    expect(sessionIndicator(row, false, baselineSeenAt(row))).toBe('idle');
  });

  it('首次看到正在运行的会话以开始时间为基线，完成后能形成红点', () => {
    const row = {
      lastMs: 100,
      latestStatus: 'running',
      latestEndedAtMs: null,
    };
    expect(baselineSeenAt(row)).toBe(100);
    expect(sessionIndicator({
      ...row,
      latestStatus: 'success',
      latestEndedAtMs: 900,
    }, false, 100)).toBe('done');
  });
});
