import { describe, expect, it } from 'vitest';
import { buildEvaluationRunRequest, type EvaluationRunDraft } from './runRequest';

function draft(overrides: Partial<EvaluationRunDraft> = {}): EvaluationRunDraft {
  return {
    name: '回归检查',
    scope: 'cases',
    suiteId: '',
    caseIds: ['ec-1', 'ec-2'],
    agentId: 'refund-agent',
    modelRef: 'default-model',
    limit: 6,
    judgeModelRef: 'judge-model',
    baselineRunId: 'er-baseline',
    ...overrides,
  };
}

describe('评测启动请求', () => {
  it('案例模式保留多选案例和 Run 级目标覆盖', () => {
    expect(buildEvaluationRunRequest(draft())).toEqual({
      name: '回归检查',
      caseIds: ['ec-1', 'ec-2'],
      target: {
        agentId: 'refund-agent',
        modelRef: 'default-model',
        limit: 6,
      },
      suiteId: null,
      judgeModelRef: 'judge-model',
      baselineRunId: 'er-baseline',
    });
  });

  it('评测集模式提交 suiteId 且不使用 Run 级目标覆盖', () => {
    expect(buildEvaluationRunRequest(draft({
      scope: 'suite',
      suiteId: 'es-regression',
    }))).toEqual({
      name: '回归检查',
      caseIds: [],
      target: {},
      suiteId: 'es-regression',
      judgeModelRef: 'judge-model',
      baselineRunId: 'er-baseline',
    });
  });

  it('两种模式都必须选择运行范围', () => {
    expect(() => buildEvaluationRunRequest(draft({ caseIds: [] })))
      .toThrow('请选择至少一个评测案例');
    expect(() => buildEvaluationRunRequest(draft({ scope: 'suite', suiteId: '' })))
      .toThrow('请选择一个评测集');
  });
});
