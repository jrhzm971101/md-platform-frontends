import { describe, expect, it } from 'vitest';

import {
  CHECK_TYPES,
  CREATABLE_DIMENSIONS,
  DIMENSION_DEFINITIONS,
  combineDimensions,
  dimensionDefinition,
  parseLines,
} from './schema';

describe('评测维度结构化配置', () => {
  it('每个可创建维度只暴露自己允许的检查类型', () => {
    for (const dimension of CREATABLE_DIMENSIONS) {
      const definition = dimensionDefinition(dimension);
      expect(definition.checkTypes.length, dimension).toBeGreaterThan(0);
      for (const type of definition.defaultCheckTypes) {
        expect(definition.checkTypes, `${dimension} 默认检查 ${type}`).toContain(type);
      }
    }

    expect(dimensionDefinition('TOOL').checkTypes).toContain('TOOL_REQUIRED');
    expect(dimensionDefinition('TOOL').checkTypes).not.toContain('SOURCES_INCLUDE');
    expect(dimensionDefinition('SKILL').checkTypes).toContain('SKILL_REQUIRED');
    expect(dimensionDefinition('RAG_MODEL').checkTypes).toContain('SOURCES_INCLUDE');
    expect(dimensionDefinition('RAG_MODEL').targetTypes).toEqual(['RAG']);
    expect(dimensionDefinition('RAG_MODEL').ragMode).toBe('MODEL');
    expect(dimensionDefinition('RAG_AGENT').ragMode).toBe('AGENT');
    expect(dimensionDefinition('LONG_TASK').checkTypes).toContain('SUBAGENT_REQUIRED');
  });

  it('每种检查都有稳定的参数定义', () => {
    for (const definition of Object.values(CHECK_TYPES)) {
      expect(definition.label).toBeTruthy();
      expect(definition.description).toBeTruthy();
      for (const field of definition.fields) {
        expect(field.key).toBeTruthy();
        expect(field.label).toBeTruthy();
      }
    }

    expect(CHECK_TYPES.ANSWER_CONTAINS.fields.map((field) => field.key)).toEqual(['keywords']);
    expect(CHECK_TYPES.CITATIONS_VALID.fields[0].defaultValue).toBe(true);
    expect(CHECK_TYPES.LLM_RUBRIC.fields[0].type).toBe('rubric');
    expect(CHECK_TYPES.SUBAGENT_MODE_REQUIRED.fields[1].type).toBe('select');
    expect(CHECK_TYPES.SUBAGENT_MODE_REQUIRED.fields[1].options?.map((item) => item.value))
      .toEqual(['SYNC', 'ASYNC']);
  });

  it('目标类型与输入键符合维度语义', () => {
    expect(DIMENSION_DEFINITIONS.PROMPT.targetTypes).toEqual([
      'AGENT',
      'HARNESS_AGENT',
      'WORKFLOW',
    ]);
    expect(DIMENSION_DEFINITIONS.PROMPT.inputKey).toBe('message');
    expect(DIMENSION_DEFINITIONS.RAG_MODEL.inputKey).toBe('query');
    expect(DIMENSION_DEFINITIONS.RAG_AGENT.targetTypes).toEqual(['RAG']);
  });

  it('文本列表支持换行和逗号输入', () => {
    expect(parseLines('query_order\ncreate_refund，query_policy,  '))
      .toEqual(['query_order', 'create_refund', 'query_policy']);
    expect(parseLines(['a', ' b ', ''])).toEqual(['a', 'b']);
  });

  it('多选维度取共同目标并合并检查能力', () => {
    const agent = combineDimensions(['PROMPT', 'TOOL', 'LONG_TASK']);
    expect(agent.targetTypes).toEqual(['AGENT', 'HARNESS_AGENT', 'WORKFLOW']);
    expect(agent.checkTypes).toContain('ANSWER_CONTAINS');
    expect(agent.checkTypes).toContain('TOOL_REQUIRED');
    expect(agent.checkTypes).toContain('SUBAGENT_REQUIRED');

    const rag = combineDimensions(['RAG_MODEL']);
    expect(rag.targetTypes).toEqual(['RAG']);
    expect(rag.ragMode).toBe('MODEL');

    const incompatible = combineDimensions(['TOOL', 'RAG_MODEL']);
    expect(incompatible.targetTypes).toEqual([]);
  });
});
