import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from '@e965/xlsx';

const PROJECT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = process.env.EVALUATION_BUNDLE_JSON ?? path.resolve(
  PROJECT_DIR,
  '../../md-admin-platform/docs/agent/evaluation-interview-demo-bundle.json',
);
const OUTPUT = path.resolve(
  PROJECT_DIR,
  'public/templates/evaluation-import-template.xlsx',
);

const bundle = JSON.parse(fs.readFileSync(SOURCE, 'utf8'));
const workbook = XLSX.utils.book_new();

const bindings = [
  ['绑定名', '值', '说明'],
  ['agentId', bundle.bindings.agentId ?? '', '普通 Agent、Tool、Skill 和长任务案例使用的业务 Agent'],
  ['harnessAgentId', bundle.bindings.harnessAgentId ?? '', 'Harness 编排案例使用的 HARNESS Agent'],
  ['ragAgentId', bundle.bindings.ragAgentId ?? '', 'RAG Agent 案例使用的知识库 Agent'],
  ['modelRef', bundle.bindings.modelRef ?? '', 'RAG MODEL 或辅助模型 Key'],
  ['skillId', bundle.bindings.skillId ?? '', 'Skill 案例使用的 Skill ID'],
  ['subagentId', bundle.bindings.subagentId ?? '', '子 Agent 编排案例使用的子 Agent 标识'],
];
XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(bindings), '资源绑定');

const caseHeader = [
  'caseKey', '名称', '评测维度', '输入类型', '输入内容', '目标类型',
  'Agent ID', 'Workflow Key', '模型 Key', 'RAG 模式', '知识片段数',
  '等待子Agent', '子Agent等待毫秒', '预期信息JSON', '检查规则JSON', '标签', '启用',
];
const caseRows = bundle.cases.map((item) => {
  const target = item.target ?? {};
  const input = item.input ?? {};
  const inputType = Object.hasOwn(input, 'query') ? 'query' : 'message';
  return [
    item.caseKey,
    item.name,
    (item.dimensions ?? []).join(','),
    inputType,
    input[inputType] ?? '',
    target.type ?? '',
    target.agentId ?? '',
    target.workflowKey ?? '',
    target.modelRef ?? '',
    target.mode ?? '',
    target.limit ?? '',
    target.waitForSubagents === undefined ? '' : (target.waitForSubagents ? '是' : '否'),
    target.subagentWaitMs ?? '',
    JSON.stringify(item.expected ?? {}),
    JSON.stringify(item.checks ?? []),
    (item.tags ?? []).join('、'),
    item.enabled === false ? '否' : '是',
  ];
});
XLSX.utils.book_append_sheet(
  workbook,
  XLSX.utils.aoa_to_sheet([caseHeader, ...caseRows]),
  '评测数据',
);

const suiteRows = bundle.suites.map((item) => [
  item.suiteKey,
  item.name,
  item.description ?? '',
  (item.caseKeys ?? []).join('|'),
  item.enabled === false ? '否' : '是',
]);
XLSX.utils.book_append_sheet(
  workbook,
  XLSX.utils.aoa_to_sheet([
    ['suiteKey', '名称', '说明', 'caseKeys', '启用'],
    ...suiteRows,
  ]),
  '评测集',
);

for (const [name, widths] of Object.entries({
  资源绑定: [18, 30, 55],
  评测数据: [34, 34, 18, 12, 70, 16, 28, 24, 20, 12, 12, 14, 16, 70, 90, 28, 10],
  评测集: [28, 34, 60, 100, 10],
})) {
  const sheet = workbook.Sheets[name];
  sheet['!cols'] = widths.map((wch) => ({ wch }));
  sheet['!autofilter'] = { ref: sheet['!ref'] };
  if (sheet['!ref']) {
    const range = XLSX.utils.decode_range(sheet['!ref']);
    sheet['!freeze'] = { xSplit: 0, ySplit: 1, topLeftCell: 'A2', state: 'frozen' };
    sheet['!views'] = [{ ...sheet['!freeze'] }];
    for (let row = range.s.r; row <= range.e.r; row += 1) {
      for (let col = range.s.c; col <= range.e.c; col += 1) {
        const cell = sheet[XLSX.utils.encode_cell({ r: row, c: col })];
        if (cell) {
          cell.s = {
            alignment: { vertical: 'top', wrapText: true },
            font: row === 0 ? { bold: true } : undefined,
          };
        }
      }
    }
  }
}

fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
const output = XLSX.write(workbook, {
  type: 'buffer',
  bookType: 'xlsx',
  compression: true,
});
fs.writeFileSync(OUTPUT, output);
console.log(
  `Generated ${OUTPUT}: ${bundle.cases.length} cases, ${bundle.suites.length} suites`,
);
