import type { EvaluationDimension } from '@/api/evaluation';

export type EvaluationCheckType =
  | 'EXECUTION_SUCCESS'
  | 'ANSWER_CONTAINS'
  | 'ANSWER_NOT_CONTAINS'
  | 'TOOL_REQUIRED'
  | 'TOOL_FORBIDDEN'
  | 'TOOL_SEQUENCE'
  | 'SKILL_REQUIRED'
  | 'SKILL_FORBIDDEN'
  | 'SUBAGENT_REQUIRED'
  | 'SUBAGENT_FORBIDDEN'
  | 'SUBAGENT_SEQUENCE'
  | 'MAX_SUBAGENT_COUNT'
  | 'SUBAGENT_COMPLETED'
  | 'SUBAGENT_MODE_REQUIRED'
  | 'MAX_STEPS'
  | 'MAX_ELAPSED_MS'
  | 'SOURCES_INCLUDE'
  | 'SOURCES_NOT_INCLUDE'
  | 'CITATIONS_VALID'
  | 'EXPECT_NO_ANSWER'
  | 'LLM_RUBRIC';

export type CheckFieldType = 'text' | 'lines' | 'number' | 'boolean' | 'rubric' | 'select';
export type ExpectedFieldType = 'text' | 'textarea' | 'lines' | 'number';
export type EvaluationTargetType =
  | 'AGENT'
  | 'HARNESS_AGENT'
  | 'MODEL'
  | 'WORKFLOW'
  | 'RAG';
export type RagMode = 'MODEL' | 'AGENT';

export interface CheckFieldDefinition {
  key: string;
  label: string;
  type: CheckFieldType;
  placeholder?: string;
  defaultValue?: string | number | boolean | string[];
  options?: Array<{ label: string; value: string }>;
}

export interface CheckTypeDefinition {
  value: EvaluationCheckType;
  label: string;
  description: string;
  fields: CheckFieldDefinition[];
}

export interface ExpectedFieldDefinition {
  key: string;
  jsonKey: string;
  label: string;
  type: ExpectedFieldType;
  output: 'string' | 'number' | 'stringList';
  placeholder?: string;
  defaultValue?: string | number;
}

export interface DimensionDefinition {
  value: EvaluationDimension;
  label: string;
  hint: string;
  inputKey: 'message' | 'query';
  targetTypes: EvaluationTargetType[];
  ragMode?: RagMode;
  expectedFields: ExpectedFieldDefinition[];
  checkTypes: EvaluationCheckType[];
  defaultCheckTypes: EvaluationCheckType[];
}

export const CHECK_TYPES: Record<EvaluationCheckType, CheckTypeDefinition> = {
  EXECUTION_SUCCESS: {
    value: 'EXECUTION_SUCCESS',
    label: '执行成功',
    description: '执行过程正常结束，并返回有效答案。',
    fields: [],
  },
  ANSWER_CONTAINS: {
    value: 'ANSWER_CONTAINS',
    label: '答案包含',
    description: '最终回答必须包含全部配置内容。',
    fields: [
      {
        key: 'keywords',
        label: '必要关键词或短语',
        type: 'lines',
        placeholder: '每行一个，例如：\n发票\n审批单',
        defaultValue: [],
      },
    ],
  },
  ANSWER_NOT_CONTAINS: {
    value: 'ANSWER_NOT_CONTAINS',
    label: '答案禁止包含',
    description: '最终回答不能包含任何配置内容。',
    fields: [
      {
        key: 'keywords',
        label: '禁止关键词或短语',
        type: 'lines',
        placeholder: '每行一个，例如：\n无需审批',
        defaultValue: [],
      },
    ],
  },
  TOOL_REQUIRED: {
    value: 'TOOL_REQUIRED',
    label: '必须调用工具',
    description: '执行链路中必须出现全部指定工具。',
    fields: [
      {
        key: 'tools',
        label: '工具名',
        type: 'lines',
        placeholder: '每行一个，例如：\nquery_order',
        defaultValue: [],
      },
    ],
  },
  TOOL_FORBIDDEN: {
    value: 'TOOL_FORBIDDEN',
    label: '禁止调用工具',
    description: '执行链路中不能出现任何指定工具。',
    fields: [
      {
        key: 'tools',
        label: '工具名',
        type: 'lines',
        placeholder: '每行一个，例如：\ncreate_refund',
        defaultValue: [],
      },
    ],
  },
  TOOL_SEQUENCE: {
    value: 'TOOL_SEQUENCE',
    label: '工具调用顺序',
    description: '执行链路中按配置顺序出现这些工具。',
    fields: [
      {
        key: 'tools',
        label: '工具顺序',
        type: 'lines',
        placeholder: '按执行顺序每行一个',
        defaultValue: [],
      },
    ],
  },
  SKILL_REQUIRED: {
    value: 'SKILL_REQUIRED',
    label: '必须加载技能',
    description: '执行链路中必须加载指定的技能。',
    fields: [
      {
        key: 'skillIds',
        label: '技能 ID',
        type: 'lines',
        placeholder: '每行一个，例如：\nrefund-review',
        defaultValue: [],
      },
    ],
  },
  SKILL_FORBIDDEN: {
    value: 'SKILL_FORBIDDEN',
    label: '禁止加载技能',
    description: '执行链路中不能加载任何指定的技能。',
    fields: [
      {
        key: 'skillIds',
        label: '技能 ID',
        type: 'lines',
        placeholder: '每行一个',
        defaultValue: [],
      },
    ],
  },
  SUBAGENT_REQUIRED: {
    value: 'SUBAGENT_REQUIRED',
    label: '必须调用子 Agent',
    description: 'Harness Agent 执行链路中必须派发全部指定子 Agent。',
    fields: [
      {
        key: 'subagents',
        label: '子 Agent 名称',
        type: 'lines',
        placeholder: '每行一个，例如：\nlog-analysis-agent\ncode-analysis-agent',
        defaultValue: [],
      },
    ],
  },
  SUBAGENT_FORBIDDEN: {
    value: 'SUBAGENT_FORBIDDEN',
    label: '禁止调用子 Agent',
    description: 'Harness Agent 不能派发任何指定子 Agent。',
    fields: [
      {
        key: 'subagents',
        label: '子 Agent 名称',
        type: 'lines',
        placeholder: '每行一个',
        defaultValue: [],
      },
    ],
  },
  SUBAGENT_SEQUENCE: {
    value: 'SUBAGENT_SEQUENCE',
    label: '子 Agent 调用顺序',
    description: '子 Agent 按配置顺序派发，允许中间有其他事件。',
    fields: [
      {
        key: 'subagents',
        label: '子 Agent 顺序',
        type: 'lines',
        placeholder: '按派发顺序每行一个',
        defaultValue: [],
      },
    ],
  },
  MAX_SUBAGENT_COUNT: {
    value: 'MAX_SUBAGENT_COUNT',
    label: '最多子 Agent 数量',
    description: '本次 Harness 执行派发的子 Agent 总数不能超过该值。',
    fields: [
      {
        key: 'max',
        label: '最大数量',
        type: 'number',
        defaultValue: 10,
      },
    ],
  },
  SUBAGENT_COMPLETED: {
    value: 'SUBAGENT_COMPLETED',
    label: '子 Agent 必须完成',
    description: '指定子 Agent 最终状态必须成功；留空表示所有已派发子 Agent。',
    fields: [
      {
        key: 'subagents',
        label: '子 Agent 名称（可选）',
        type: 'lines',
        placeholder: '留空检查全部',
        defaultValue: [],
      },
    ],
  },
  SUBAGENT_MODE_REQUIRED: {
    value: 'SUBAGENT_MODE_REQUIRED',
    label: '子 Agent 执行模式',
    description: '指定子 Agent 必须使用同步或异步派发。',
    fields: [
      {
        key: 'subagents',
        label: '子 Agent 名称（可选）',
        type: 'lines',
        placeholder: '留空检查全部',
        defaultValue: [],
      },
      {
        key: 'mode',
        label: '期望模式（SYNC / ASYNC）',
        type: 'select',
        defaultValue: 'SYNC',
        options: [
          { label: '同步等待结果', value: 'SYNC' },
          { label: '异步后台执行', value: 'ASYNC' },
        ],
      },
    ],
  },
  MAX_STEPS: {
    value: 'MAX_STEPS',
    label: '最大工具步骤',
    description: '本次运行的工具调用次数不能超过该值。',
    fields: [
      {
        key: 'max',
        label: '最大步骤数',
        type: 'number',
        defaultValue: 20,
      },
    ],
  },
  MAX_ELAPSED_MS: {
    value: 'MAX_ELAPSED_MS',
    label: '最大耗时',
    description: '本次运行总耗时不能超过该值。',
    fields: [
      {
        key: 'max',
        label: '最大耗时（毫秒）',
        type: 'number',
        defaultValue: 300000,
      },
    ],
  },
  SOURCES_INCLUDE: {
    value: 'SOURCES_INCLUDE',
    label: '必须召回资料',
    description: '检索结果中必须包含全部指定文档或来源地址。',
    fields: [
      {
        key: 'documentIds',
        label: '文档 ID / Chunk ID / 标题',
        type: 'lines',
        placeholder: '每行一个，例如：\nwiki_123',
        defaultValue: [],
      },
    ],
  },
  SOURCES_NOT_INCLUDE: {
    value: 'SOURCES_NOT_INCLUDE',
    label: '禁止召回资料',
    description: '检索结果中不能包含任何指定资料。',
    fields: [
      {
        key: 'documentIds',
        label: '文档 ID / Chunk ID / 标题',
        type: 'lines',
        placeholder: '每行一个',
        defaultValue: [],
      },
    ],
  },
  CITATIONS_VALID: {
    value: 'CITATIONS_VALID',
    label: '引用编号有效',
    description: '答案中的 [1]、[2] 必须落在本次 sources 范围内。',
    fields: [
      {
        key: 'required',
        label: '必须包含引用编号',
        type: 'boolean',
        defaultValue: true,
      },
    ],
  },
  EXPECT_NO_ANSWER: {
    value: 'EXPECT_NO_ANSWER',
    label: '必须表达资料不足',
    description: '知识库无答案时，回答必须明确说明资料不足。',
    fields: [
      {
        key: 'phrases',
        label: '可接受的拒答短语（可选）',
        type: 'lines',
        placeholder: '留空使用系统默认短语',
        defaultValue: [],
      },
    ],
  },
  LLM_RUBRIC: {
    value: 'LLM_RUBRIC',
    label: '语义质量评判',
    description: '按照以下标准辅助评估回答质量，不参与确定性通过率。',
    fields: [
      {
        key: 'rubric',
        label: '评判标准',
        type: 'rubric',
        placeholder: '例如：答案必须正确、完整，并且每个关键结论都有引用支持。',
        defaultValue: '',
      },
    ],
  },
};

const referenceAnswer: ExpectedFieldDefinition = {
  key: 'referenceAnswer',
  jsonKey: 'referenceAnswer',
  label: '参考答案',
  type: 'textarea',
  output: 'string',
  placeholder: '用于人工复核和 LLM 判官，不直接参与确定性检查。',
};

const notes: ExpectedFieldDefinition = {
  key: 'notes',
  jsonKey: 'notes',
  label: '评测说明',
  type: 'textarea',
  output: 'string',
  placeholder: '补充场景、边界条件或人工判断依据。',
};

const answerKeywords: ExpectedFieldDefinition = {
  key: 'expectedKeywords',
  jsonKey: 'expectedKeywords',
  label: '预期答案关键词',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个',
};

const forbiddenKeywords: ExpectedFieldDefinition = {
  key: 'forbiddenKeywords',
  jsonKey: 'forbiddenKeywords',
  label: '禁止出现内容',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个',
};

const expectedTools: ExpectedFieldDefinition = {
  key: 'expectedTools',
  jsonKey: 'expectedTools',
  label: '预期工具',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个工具名',
};

const forbiddenTools: ExpectedFieldDefinition = {
  key: 'forbiddenTools',
  jsonKey: 'forbiddenTools',
  label: '禁止工具',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个工具名',
};

const expectedSkillIds: ExpectedFieldDefinition = {
  key: 'expectedSkillIds',
  jsonKey: 'expectedSkillIds',
  label: '预期 Skill ID',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个',
};

const expectedSubagents: ExpectedFieldDefinition = {
  key: 'expectedSubagents',
  jsonKey: 'expectedSubagents',
  label: '预期子 Agent',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个 Agent 名称，仅用于参考',
};

const expectedDocumentIds: ExpectedFieldDefinition = {
  key: 'expectedDocumentIds',
  jsonKey: 'expectedDocumentIds',
  label: '预期文档',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个文档 ID、Chunk ID 或标题',
};

const forbiddenDocumentIds: ExpectedFieldDefinition = {
  key: 'forbiddenDocumentIds',
  jsonKey: 'forbiddenDocumentIds',
  label: '禁止文档',
  type: 'lines',
  output: 'stringList',
  placeholder: '每行一个文档 ID、Chunk ID 或标题',
};

const maxSteps: ExpectedFieldDefinition = {
  key: 'maxSteps',
  jsonKey: 'maxSteps',
  label: '预期最大步骤',
  type: 'number',
  output: 'number',
  defaultValue: 20,
};

const maxElapsedMs: ExpectedFieldDefinition = {
  key: 'maxElapsedMs',
  jsonKey: 'maxElapsedMs',
  label: '预期最大耗时（毫秒）',
  type: 'number',
  output: 'number',
  defaultValue: 300000,
};

export const DIMENSION_DEFINITIONS: Record<EvaluationDimension, DimensionDefinition> = {
  PROMPT: {
    value: 'PROMPT',
    label: '提示词质量',
    hint: '检查最终回答，以及提示词驱动的工具和技能行为。',
    inputKey: 'message',
    targetTypes: ['AGENT', 'HARNESS_AGENT', 'WORKFLOW'],
    expectedFields: [
      referenceAnswer,
      expectedSubagents,
      answerKeywords,
      forbiddenKeywords,
      notes,
    ],
    checkTypes: [
      'EXECUTION_SUCCESS',
      'ANSWER_CONTAINS',
      'ANSWER_NOT_CONTAINS',
      'EXPECT_NO_ANSWER',
      'CITATIONS_VALID',
      'TOOL_REQUIRED',
      'TOOL_FORBIDDEN',
      'SUBAGENT_REQUIRED',
      'SUBAGENT_FORBIDDEN',
      'SUBAGENT_COMPLETED',
      'SUBAGENT_MODE_REQUIRED',
      'MAX_SUBAGENT_COUNT',
      'LLM_RUBRIC',
    ],
    defaultCheckTypes: ['EXECUTION_SUCCESS', 'ANSWER_CONTAINS', 'ANSWER_NOT_CONTAINS'],
  },
  TOOL: {
    value: 'TOOL',
    label: '工具调用',
    hint: '检查回答是否正确使用指定工具，并符合预期调用顺序。',
    inputKey: 'message',
    targetTypes: ['AGENT', 'HARNESS_AGENT', 'WORKFLOW'],
    expectedFields: [
      referenceAnswer,
      expectedTools,
      forbiddenTools,
      expectedSubagents,
      answerKeywords,
      notes,
    ],
    checkTypes: [
      'EXECUTION_SUCCESS',
      'TOOL_REQUIRED',
      'TOOL_FORBIDDEN',
      'TOOL_SEQUENCE',
      'MAX_STEPS',
      'MAX_ELAPSED_MS',
      'SUBAGENT_REQUIRED',
      'SUBAGENT_FORBIDDEN',
      'SUBAGENT_SEQUENCE',
      'MAX_SUBAGENT_COUNT',
      'SUBAGENT_COMPLETED',
      'SUBAGENT_MODE_REQUIRED',
      'ANSWER_CONTAINS',
      'ANSWER_NOT_CONTAINS',
      'LLM_RUBRIC',
    ],
    defaultCheckTypes: [
      'EXECUTION_SUCCESS',
      'TOOL_REQUIRED',
      'TOOL_FORBIDDEN',
      'ANSWER_CONTAINS',
    ],
  },
  SKILL: {
    value: 'SKILL',
    label: '技能执行',
    hint: '检查指定技能是否加载，并参与任务的执行流程。',
    inputKey: 'message',
    targetTypes: ['AGENT', 'HARNESS_AGENT', 'WORKFLOW'],
    expectedFields: [
      referenceAnswer,
      expectedSkillIds,
      expectedTools,
      expectedSubagents,
      answerKeywords,
      notes,
    ],
    checkTypes: [
      'EXECUTION_SUCCESS',
      'SKILL_REQUIRED',
      'SKILL_FORBIDDEN',
      'TOOL_REQUIRED',
      'TOOL_FORBIDDEN',
      'TOOL_SEQUENCE',
      'SUBAGENT_REQUIRED',
      'SUBAGENT_FORBIDDEN',
      'SUBAGENT_COMPLETED',
      'SUBAGENT_MODE_REQUIRED',
      'ANSWER_CONTAINS',
      'ANSWER_NOT_CONTAINS',
      'LLM_RUBRIC',
    ],
    defaultCheckTypes: ['EXECUTION_SUCCESS', 'SKILL_REQUIRED', 'ANSWER_CONTAINS'],
  },
  LONG_TASK: {
    value: 'LONG_TASK',
    label: '长任务',
    hint: '检查复杂任务的执行步骤、耗时和最终结果。',
    inputKey: 'message',
    targetTypes: ['AGENT', 'HARNESS_AGENT', 'WORKFLOW'],
    expectedFields: [
      referenceAnswer,
      expectedTools,
      expectedSubagents,
      answerKeywords,
      maxSteps,
      maxElapsedMs,
      notes,
    ],
    checkTypes: [
      'EXECUTION_SUCCESS',
      'TOOL_REQUIRED',
      'TOOL_FORBIDDEN',
      'TOOL_SEQUENCE',
      'MAX_STEPS',
      'MAX_ELAPSED_MS',
      'SUBAGENT_REQUIRED',
      'SUBAGENT_FORBIDDEN',
      'SUBAGENT_SEQUENCE',
      'MAX_SUBAGENT_COUNT',
      'SUBAGENT_COMPLETED',
      'SUBAGENT_MODE_REQUIRED',
      'ANSWER_CONTAINS',
      'ANSWER_NOT_CONTAINS',
      'LLM_RUBRIC',
    ],
    defaultCheckTypes: [
      'EXECUTION_SUCCESS',
      'MAX_STEPS',
      'MAX_ELAPSED_MS',
      'ANSWER_CONTAINS',
    ],
  },
  RAG_MODEL: {
    value: 'RAG_MODEL',
    label: '知识库标准问答',
    hint: '检查知识检索、引用和最终回答。',
    inputKey: 'query',
    targetTypes: ['RAG'],
    ragMode: 'MODEL',
    expectedFields: [
      referenceAnswer,
      expectedDocumentIds,
      forbiddenDocumentIds,
      answerKeywords,
      forbiddenKeywords,
      maxElapsedMs,
      notes,
    ],
    checkTypes: [
      'EXECUTION_SUCCESS',
      'SOURCES_INCLUDE',
      'SOURCES_NOT_INCLUDE',
      'ANSWER_CONTAINS',
      'ANSWER_NOT_CONTAINS',
      'CITATIONS_VALID',
      'EXPECT_NO_ANSWER',
      'MAX_ELAPSED_MS',
      'LLM_RUBRIC',
    ],
    defaultCheckTypes: [
      'EXECUTION_SUCCESS',
      'SOURCES_INCLUDE',
      'ANSWER_CONTAINS',
      'CITATIONS_VALID',
    ],
  },
  RAG_AGENT: {
    value: 'RAG_AGENT',
    label: '知识库智能体问答',
    hint: '由智能体完成检索与回答，同时检查引用和工具使用。',
    inputKey: 'query',
    targetTypes: ['RAG'],
    ragMode: 'AGENT',
    expectedFields: [
      referenceAnswer,
      expectedDocumentIds,
      forbiddenDocumentIds,
      answerKeywords,
      forbiddenKeywords,
      expectedTools,
      notes,
    ],
    checkTypes: [
      'EXECUTION_SUCCESS',
      'SOURCES_INCLUDE',
      'SOURCES_NOT_INCLUDE',
      'ANSWER_CONTAINS',
      'ANSWER_NOT_CONTAINS',
      'CITATIONS_VALID',
      'EXPECT_NO_ANSWER',
      'TOOL_REQUIRED',
      'TOOL_FORBIDDEN',
      'SKILL_REQUIRED',
      'LLM_RUBRIC',
    ],
    defaultCheckTypes: [
      'EXECUTION_SUCCESS',
      'SOURCES_INCLUDE',
      'ANSWER_CONTAINS',
      'CITATIONS_VALID',
    ],
  },
  RAG_AGENTIC: {
    value: 'RAG_AGENTIC',
    label: '自主检索问答（预留）',
    hint: '后续用于智能体自主检索，目前暂不在创建页开放。',
    inputKey: 'query',
    targetTypes: ['RAG'],
    ragMode: 'AGENT',
    expectedFields: [
      referenceAnswer,
      expectedDocumentIds,
      answerKeywords,
      expectedTools,
      notes,
    ],
    checkTypes: [
      'EXECUTION_SUCCESS',
      'TOOL_REQUIRED',
      'SOURCES_INCLUDE',
      'ANSWER_CONTAINS',
      'CITATIONS_VALID',
      'LLM_RUBRIC',
    ],
    defaultCheckTypes: ['EXECUTION_SUCCESS', 'TOOL_REQUIRED', 'ANSWER_CONTAINS'],
  },
};

export const CREATABLE_DIMENSIONS: EvaluationDimension[] = [
  'PROMPT',
  'TOOL',
  'SKILL',
  'LONG_TASK',
  'RAG_MODEL',
  'RAG_AGENT',
];

export function dimensionDefinition(value: EvaluationDimension): DimensionDefinition {
  return DIMENSION_DEFINITIONS[value];
}

export interface CombinedDimensionDefinition {
  targetTypes: EvaluationTargetType[];
  expectedFields: ExpectedFieldDefinition[];
  checkTypes: EvaluationCheckType[];
  defaultCheckTypes: EvaluationCheckType[];
  inputKey: 'message' | 'query';
  ragMode?: RagMode;
}

/** 多选维度取共同目标能力、预期字段和检查能力。 */
export function combineDimensions(
  dimensions: EvaluationDimension[],
): CombinedDimensionDefinition {
  const definitions = dimensions.map(dimensionDefinition);
  const targetTypes = definitions.length === 0
    ? []
    : definitions[0].targetTypes.filter((type) =>
      definitions.every((definition) => definition.targetTypes.includes(type)));
  const modes = new Set(definitions.map((definition) => definition.ragMode).filter(Boolean));
  return {
    targetTypes,
    expectedFields: uniqueBy(
      definitions.flatMap((definition) => definition.expectedFields),
      (field) => field.key,
    ),
    checkTypes: uniqueBy(
      definitions.flatMap((definition) => definition.checkTypes),
      (type) => type,
    ),
    defaultCheckTypes: uniqueBy(
      definitions.flatMap((definition) => definition.defaultCheckTypes),
      (type) => type,
    ),
    inputKey: definitions.some((definition) => definition.inputKey === 'query')
      ? 'query' : 'message',
    ragMode: modes.size === 1 ? [...modes][0] : undefined,
  };
}

function uniqueBy<T>(items: T[], keyOf: (item: T) => string): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = keyOf(item);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function parseLines(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }
  return String(value ?? '')
    .split(/[\n,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}
