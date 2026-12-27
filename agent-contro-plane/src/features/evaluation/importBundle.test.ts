import { describe, expect, it } from 'vitest';
import {
  materializeEvaluationBundle,
  type EvaluationBundleFile,
} from './importBundle';

const raw: EvaluationBundleFile = {
  version: 1,
  title: '回归包',
  bindings: {
    agentId: 'rabbitmq_agent',
    modelRef: 'ds-flash',
  },
  cases: [{
    caseKey: 'p1',
    name: 'Prompt 示例',
    dimensions: ['PROMPT'],
    input: { message: '测试 {{agentId}}' },
    target: { type: 'AGENT', agentId: '{{agentId}}' },
    expected: {},
    checks: [],
    tags: [],
    enabled: true,
  }],
  suites: [{
    suiteKey: 'prompt-regression',
    name: 'Prompt 回归集',
    caseKeys: ['p1'],
    enabled: true,
  }],
};

describe('评测包导入', () => {
  it('提交前把占位符替换为当前环境资源且不修改原包', () => {
    const materialized = materializeEvaluationBundle(raw, {
      agentId: 'agent-current',
      modelRef: 'model-current',
    });

    expect(materialized.cases[0].target).toEqual({
      type: 'AGENT',
      agentId: 'agent-current',
    });
    expect(materialized.cases[0].input).toEqual({ message: '测试 agent-current' });
    expect(raw.cases[0]!.target!.agentId).toBe('{{agentId}}');
  });

  it('缺少资源绑定时明确报错', () => {
    expect(() => materializeEvaluationBundle(raw, { agentId: '' }))
      .toThrow('业务 Agent');
  });
});
