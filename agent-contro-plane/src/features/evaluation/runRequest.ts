export type EvaluationRunScope = 'cases' | 'suite';

export interface EvaluationRunDraft {
  name: string;
  scope: EvaluationRunScope;
  suiteId: string;
  caseIds: string[];
  agentId: string;
  modelRef: string;
  limit: number;
  judgeModelRef: string;
  baselineRunId: string;
}

export interface EvaluationRunRequest {
  name?: string;
  caseIds: string[];
  target: Record<string, unknown>;
  suiteId: string | null;
  judgeModelRef: string | null;
  baselineRunId: string | null;
}

/**
 * 把页面上的两种启动方式整理成同一个 Run 请求。
 *
 * <p>案例模式允许覆盖执行目标；评测集模式使用集合内每个案例自己的目标，
 * 因此不发送 Run 级 target 覆盖。
 */
export function buildEvaluationRunRequest(draft: EvaluationRunDraft): EvaluationRunRequest {
  if (draft.scope === 'suite') {
    if (!draft.suiteId) {
      throw new Error('请选择一个评测集');
    }
    return {
      name: draft.name.trim() || undefined,
      caseIds: [],
      target: {},
      suiteId: draft.suiteId,
      judgeModelRef: draft.judgeModelRef || null,
      baselineRunId: draft.baselineRunId || null,
    };
  }

  if (!draft.caseIds.length) {
    throw new Error('请选择至少一个评测案例');
  }
  const target: Record<string, unknown> = {};
  if (draft.agentId) target.agentId = draft.agentId;
  if (draft.modelRef) target.modelRef = draft.modelRef;
  if (draft.limit > 0) target.limit = draft.limit;
  return {
    name: draft.name.trim() || undefined,
    caseIds: draft.caseIds,
    target,
    suiteId: null,
    judgeModelRef: draft.judgeModelRef || null,
    baselineRunId: draft.baselineRunId || null,
  };
}
