import { describe, expect, it } from 'vitest';
import { scheduleTriggerText, toSchedulePayload } from './presentation';

describe('定时任务页面展示与请求映射', () => {
  it('Cron / 固定频率 / 固定延迟都转成可读规则', () => {
    const base = {
      scheduleKey: 'sch-test',
      displayName: '测试',
      description: null,
      agentName: 'agent',
      promptKey: null,
      taskText: '任务',
      scheduleMode: 'CRON',
      cronExpression: '0 0 9 * * ?',
      fixedRateMs: null,
      fixedDelayMs: null,
      initialDelayMs: 0,
      zoneId: 'Asia/Shanghai',
      misfirePolicy: 'DO_NOTHING',
      concurrencyPolicy: 'SKIP',
      sessionPolicy: 'SAME_DAY',
      runTimeoutMs: 1_800_000,
      state: 'ENABLED',
      syncError: null,
      nextFireAtMs: null,
      lastRunAtMs: null,
      lastRunStatus: null,
      lastScheduleRunId: null,
      createdBy: 'tester',
      updatedBy: 'tester',
      createdAtMs: 1,
      updatedAtMs: 1,
    } as const;

    expect(scheduleTriggerText({ ...base })).toBe('0 0 9 * * ?');
    expect(scheduleTriggerText({ ...base, scheduleMode: 'FIXED_RATE', fixedRateMs: 3_600_000 }))
      .toBe('每 1 小时');
    expect(scheduleTriggerText({ ...base, scheduleMode: 'FIXED_DELAY', fixedDelayMs: 120_000 }))
      .toBe('结束后 2 分钟');
  });

  it('创建请求只提交当前调度模式需要的字段', () => {
    const payload = toSchedulePayload({
      displayName: '每日任务',
      description: '',
      agentName: 'agent',
      inputMode: 'TEXT',
      promptKey: 'unused',
      taskText: '生成日报',
      scheduleMode: 'FIXED_DELAY',
      cronExpression: 'unused',
      fixedIntervalSeconds: 120,
      zoneId: 'Asia/Shanghai',
      misfirePolicy: 'DO_NOTHING',
      concurrencyPolicy: 'SKIP',
      sessionPolicy: 'SAME_DAY',
      runTimeoutMinutes: 30,
    });

    expect(payload.promptKey).toBeNull();
    expect(payload.taskText).toBe('生成日报');
    expect(payload.cronExpression).toBeNull();
    expect(payload.fixedRateMs).toBeNull();
    expect(payload.fixedDelayMs).toBe(120_000);
    expect(payload.runTimeoutMs).toBe(1_800_000);
  });
});
