import type { WorkBook } from '@e965/xlsx';
import type {
  EvaluationCheck,
  EvaluationCaseUpsert,
  EvaluationDimension,
  EvaluationSuiteImport,
} from '@/api/evaluation';
import type { EvaluationBundleFile } from './importBundle';

type Row = Record<string, unknown>;
type InputRow = Row & { __row: number };

export async function parseEvaluationWorkbook(
  data: ArrayBuffer | Uint8Array,
): Promise<EvaluationBundleFile> {
  const XLSX = await import('@e965/xlsx');
  const workbook = XLSX.read(data, { type: 'array' });
  const bindings = Object.fromEntries(
    readRows(XLSX, workbook, '资源绑定')
      .map((row) => [text(row['绑定名']), text(row['值'])])
      .filter(([key]) => Boolean(key)),
  );
  const cases = readRows(XLSX, workbook, '评测数据').map((row) => {
    const caseKey = text(row.caseKey);
    if (!caseKey) throw rowError('评测数据', row, 'caseKey 不能为空');
    const dimensions = splitList(text(row['评测维度']), /[,，、]/)
      .map((item) => item.toUpperCase()) as EvaluationDimension[];
    if (!dimensions.length) throw rowError('评测数据', row, '至少填写一个评测维度');
    const inputType = text(row['输入类型'])
      || (dimensions.some((item) => item.startsWith('RAG')) ? 'query' : 'message');
    const inputContent = text(row['输入内容']);
    if (!inputContent) throw rowError('评测数据', row, '输入内容不能为空');
    const item: EvaluationCaseUpsert = {
      caseKey,
      name: text(row['名称']),
      dimensions,
      input: { [inputType]: inputContent },
      target: buildTarget(row),
      expected: jsonObject(row['预期信息JSON'], '评测数据', row, '预期信息JSON'),
      checks: jsonArray(row['检查规则JSON'], '评测数据', row, '检查规则JSON'),
      tags: splitList(text(row['标签']), /[,，、]/),
      enabled: parseYesNo(row['启用'], true, '评测数据', row, '启用'),
    };
    if (!item.name) throw rowError('评测数据', row, '名称不能为空');
    return item;
  });
  const byKey = new Map(cases.map((item) => [item.caseKey!, item]));
  if (byKey.size !== cases.length) throw new Error('评测数据中存在重复的 caseKey');

  const suites: EvaluationSuiteImport[] = readRows(XLSX, workbook, '评测集').map((row) => {
    const suiteKey = text(row.suiteKey);
    if (!suiteKey) throw rowError('评测集', row, 'suiteKey 不能为空');
    const caseKeys = splitList(text(row.caseKeys), /[|｜]/);
    if (!caseKeys.length) throw rowError('评测集', row, '评测集至少包含一个案例');
    const missing = caseKeys.filter((key) => !byKey.has(key));
    if (missing.length) {
      throw rowError('评测集', row, `案例不存在: ${missing.join(', ')}`);
    }
    return {
      suiteKey,
      name: text(row['名称']),
      description: text(row['说明']) || null,
      caseKeys,
      enabled: parseYesNo(row['启用'], true, '评测集', row, '启用'),
    };
  });
  if (new Set(suites.map((item) => item.suiteKey)).size !== suites.length) {
    throw new Error('评测集中存在重复的 suiteKey');
  }

  return {
    version: 1,
    title: 'Excel 评测包',
    bindings,
    cases,
    suites,
  };
}

function readRows(
  xlsx: typeof import('@e965/xlsx'),
  workbook: WorkBook,
  sheetName: string,
): InputRow[] {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) throw new Error(`Excel 缺少工作表：${sheetName}`);
  return xlsx.utils.sheet_to_json<Row>(sheet, {
    defval: '',
    raw: true,
  }).map((row, index) => ({ ...row, __row: index + 2 }));
}

function buildTarget(row: InputRow): Record<string, unknown> {
  const type = text(row['目标类型']).toUpperCase();
  if (!type) throw rowError('评测数据', row, '目标类型不能为空');
  const target: Record<string, unknown> = { type };
  if (type === 'AGENT' || type === 'HARNESS_AGENT') {
    const agentId = text(row['Agent ID']);
    if (!agentId) throw rowError('评测数据', row, `${type} 必须填写 Agent ID`);
    target.agentId = agentId;
    if (type === 'HARNESS_AGENT') {
      const wait = text(row['等待子Agent']);
      if (wait) {
        target.waitForSubagents = parseYesNo(
          wait,
          false,
          '评测数据',
          row,
          '等待子Agent',
        );
      }
      const timeout = text(row['子Agent等待毫秒']);
      if (timeout) {
        target.subagentWaitMs = numberValue(
          row['子Agent等待毫秒'],
          '评测数据',
          row,
          '子Agent等待毫秒',
        );
      }
    }
    return target;
  }
  if (type === 'WORKFLOW') {
    const workflowKey = text(row['Workflow Key']);
    if (!workflowKey) throw rowError('评测数据', row, 'WORKFLOW 必须填写 Workflow Key');
    target.workflowKey = workflowKey;
    return target;
  }
  if (type === 'MODEL') {
    const modelRef = text(row['模型 Key']);
    if (!modelRef) throw rowError('评测数据', row, 'MODEL 必须填写模型 Key');
    target.modelRef = modelRef;
    return target;
  }
  if (type === 'RAG') {
    const mode = text(row['RAG 模式']).toUpperCase();
    if (mode !== 'MODEL' && mode !== 'AGENT') {
      throw rowError('评测数据', row, 'RAG 模式只能是 MODEL 或 AGENT');
    }
    target.mode = mode;
    if (mode === 'MODEL') {
      const modelRef = text(row['模型 Key']);
      if (!modelRef) throw rowError('评测数据', row, 'RAG MODEL 必须填写模型 Key');
      target.modelRef = modelRef;
    } else {
      const agentId = text(row['Agent ID']);
      if (!agentId) throw rowError('评测数据', row, 'RAG AGENT 必须填写 Agent ID');
      target.agentId = agentId;
    }
    const limit = text(row['知识片段数']);
    if (limit) target.limit = numberValue(row['知识片段数'], '评测数据', row, '知识片段数');
    return target;
  }
  throw rowError('评测数据', row, `不支持的目标类型: ${type}`);
}

function jsonObject(
  raw: unknown,
  sheet: string,
  row: InputRow,
  field: string,
): Record<string, unknown> {
  const value = text(raw);
  if (!value) return {};
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('必须是 JSON 对象');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    throw rowError(sheet, row, `${field} 不是合法 JSON 对象: ${(error as Error).message}`);
  }
}

function jsonArray(
  raw: unknown,
  sheet: string,
  row: InputRow,
  field: string,
): EvaluationCheck[] {
  const value = text(raw);
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) throw new Error('必须是 JSON 数组');
    return parsed as EvaluationCheck[];
  } catch (error) {
    throw rowError(sheet, row, `${field} 不是合法 JSON 数组: ${(error as Error).message}`);
  }
}

function parseYesNo(
  raw: unknown,
  fallback: boolean,
  sheet: string,
  row: InputRow,
  field: string,
): boolean {
  const value = text(raw).toLowerCase();
  if (!value) return fallback;
  if (['是', 'true', '1', 'yes', 'y'].includes(value)) return true;
  if (['否', 'false', '0', 'no', 'n'].includes(value)) return false;
  throw rowError(sheet, row, `${field} 只能是“是”或“否”`);
}

function numberValue(
  raw: unknown,
  sheet: string,
  row: InputRow,
  field: string,
): number {
  const value = typeof raw === 'number' ? raw : Number(text(raw));
  if (!Number.isFinite(value)) throw rowError(sheet, row, `${field} 必须是数字`);
  return value;
}

function splitList(value: string, separator: RegExp): string[] {
  return value.split(separator).map((item) => item.trim()).filter(Boolean);
}

function text(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function rowError(
  sheet: string,
  row: InputRow,
  message: string,
): Error {
  return new Error(`${sheet} 第 ${row.__row} 行：${message}`);
}
