import type {
  EvaluationBundleImport,
  EvaluationCaseUpsert,
  EvaluationSuiteImport,
} from '@/api/evaluation';

export interface EvaluationBundleFile extends EvaluationBundleImport {
  version?: number;
  title?: string;
  bindings?: Record<string, string>;
}

/**
 * 递归替换 {{bindingName}}，且不修改读取到的原始对象。
 */
export function materializeEvaluationBundle(
  bundle: EvaluationBundleFile,
  bindings: Record<string, string>,
): EvaluationBundleImport {
  const replace = (value: unknown): unknown => {
    if (typeof value === 'string') {
      return value.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_token, name: string) => {
        const replacement = bindings[name]?.trim();
        if (!replacement) {
          throw new Error(`请先填写资源绑定：${bindingLabel(name)}（${name}）`);
        }
        return replacement;
      });
    }
    if (Array.isArray(value)) {
      return value.map(replace);
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .map(([key, item]) => [key, replace(item)]),
      );
    }
    return value;
  };
  return {
    cases: replace(bundle.cases) as EvaluationCaseUpsert[],
    suites: replace(bundle.suites ?? []) as EvaluationSuiteImport[],
  };
}

export function bindingLabel(name: string): string {
  return ({
    agentId: '业务 Agent',
    harnessAgentId: 'Harness Agent',
    ragAgentId: '知识库 Agent',
    modelRef: '回答模型',
    skillId: 'Skill ID',
    subagentId: '子 Agent ID',
  } as Record<string, string>)[name] ?? name;
}
