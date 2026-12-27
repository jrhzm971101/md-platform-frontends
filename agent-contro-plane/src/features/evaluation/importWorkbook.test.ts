import * as XLSX from '@e965/xlsx';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseEvaluationWorkbook } from './importWorkbook';

function workbookBuffer(): ArrayBuffer {
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['绑定名', '值', '说明'],
    ['agentId', 'rabbitmq_agent', '业务 Agent'],
    ['modelRef', 'ds-flash', '模型'],
  ]), '资源绑定');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    [
      'caseKey', '名称', '评测维度', '输入类型', '输入内容', '目标类型',
      'Agent ID', 'Workflow Key', '模型 Key', 'RAG 模式', '知识片段数',
      '等待子Agent', '子Agent等待毫秒', '预期信息JSON', '检查规则JSON', '标签', '启用',
    ],
    [
      'prompt-1', 'Prompt 示例', 'PROMPT,TOOL', 'message', '查询队列',
      'AGENT', '{{agentId}}', '', '', '', '', '', '',
      JSON.stringify({
        expectedKeywords: ['现象', '原因', '验证'],
        maxSteps: 12,
      }),
      JSON.stringify([{
        type: 'TOOL_REQUIRED',
        dimension: 'TOOL',
        label: '必须查询',
        veto: true,
        config: { tools: ['get-mq-resource-list', 'get-mq-resource-detail'] },
      }]),
      '回归、只读', '是',
    ],
    [
      'rag-1', 'RAG 示例', 'RAG_MODEL', 'query', '有哪些资料？',
      'RAG', '', '', '{{modelRef}}', 'MODEL', 8, '', '',
      JSON.stringify({ referenceAnswer: '应基于知识库回答' }),
      JSON.stringify([{
        type: 'CITATIONS_VALID',
        dimension: 'RAG_MODEL',
        label: '引用检查',
        veto: false,
        config: { required: false },
      }]),
      '回归', '否',
    ],
  ]), '评测数据');
  XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
    ['suiteKey', '名称', '说明', 'caseKeys', '启用'],
    ['regression-suite', '回归集', '两个案例', 'prompt-1|rag-1', '是'],
  ]), '评测集');
  const data = XLSX.write(workbook, { type: 'array', bookType: 'xlsx' });
  return data instanceof ArrayBuffer ? data : new Uint8Array(data).buffer;
}

describe('Excel 评测包解析', () => {
  it('把规范化 Sheet 转成与 JSON 导入一致的评测包', async () => {
    const bundle = await parseEvaluationWorkbook(workbookBuffer());

    expect(bundle.bindings).toEqual({
      agentId: 'rabbitmq_agent',
      modelRef: 'ds-flash',
    });
    expect(bundle.cases).toHaveLength(2);
    expect(bundle.cases[0]).toMatchObject({
      caseKey: 'prompt-1',
      dimensions: ['PROMPT', 'TOOL'],
      target: { type: 'AGENT', agentId: '{{agentId}}' },
      expected: { expectedKeywords: ['现象', '原因', '验证'], maxSteps: 12 },
      enabled: true,
    });
    expect(bundle.cases[0]!.checks).toEqual([{
      type: 'TOOL_REQUIRED',
      dimension: 'TOOL',
      label: '必须查询',
      veto: true,
      config: {
        tools: ['get-mq-resource-list', 'get-mq-resource-detail'],
      },
    }]);
    expect(bundle.cases[1]).toMatchObject({
      caseKey: 'rag-1',
      target: {
        type: 'RAG',
        mode: 'MODEL',
        modelRef: '{{modelRef}}',
        limit: 8,
      },
      enabled: false,
    });
    expect(bundle.cases[1]!.checks![0].config).toEqual({ required: false });
    expect(bundle.suites).toEqual([{
      suiteKey: 'regression-suite',
      name: '回归集',
      description: '两个案例',
      caseKeys: ['prompt-1', 'rag-1'],
      enabled: true,
    }]);
  });

  it('可以完整解析随前端发布的回归模板', async () => {
    const bytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public/templates/evaluation-import-template.xlsx'),
    );
    const bundle = await parseEvaluationWorkbook(new Uint8Array(bytes));

    expect(bundle.title).toBe('Excel 评测包');
    expect(bundle.cases).toHaveLength(104);
    expect(bundle.suites).toHaveLength(19);
    expect(bundle.cases.filter((item) => item.enabled === false)).toHaveLength(31);
    expect(bundle.bindings).toMatchObject({
      agentId: 'rabbitmq_agent',
      ragAgentId: 'rag_agent',
      modelRef: 'ds-flash',
    });
    const allTools = bundle.suites.find((item) => item.suiteKey === 'all-tools-coverage');
    expect(allTools?.caseKeys).toHaveLength(82);
    const domainSuiteKeys = bundle.suites
      .filter((item) => item.suiteKey.endsWith('-domain-regression'))
      .map((item) => item.suiteKey);
    expect(domainSuiteKeys).toHaveLength(10);
    expect(domainSuiteKeys).toEqual(expect.arrayContaining([
      'k8s-domain-regression',
      'nacos-domain-regression',
      'rabbitmq-domain-regression',
    ]));
    const k8sSuite = bundle.suites.find((item) => item.suiteKey === 'k8s-domain-regression');
    expect(k8sSuite?.caseKeys).toHaveLength(9);
    const databaseSuite = bundle.suites.find((item) => item.suiteKey === 'database-domain-regression');
    expect(databaseSuite?.caseKeys).toHaveLength(7);
    expect(bundle.cases.find((item) => item.caseKey === 'tool-catalog-get-nacos-config')?.target)
      .toMatchObject({ type: 'AGENT', agentId: 'nacos_agent' });
  });
});
