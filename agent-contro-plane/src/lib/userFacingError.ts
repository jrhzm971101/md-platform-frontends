/*
 * 用户可见错误的统一归一化。
 *
 * 后端错误正文可能是普通 JSON、SSE `data:` 包装的 JSON，或者已经结构化的 error 帧。
 * 页面不应该展示协议形态的文本；权限拒绝还需要从 `RESOURCE_ACCESS_DENIED` 中提取
 * 资源信息，再由页面或通知层转换成面向用户的说明。
 */

export type UserFacingErrorKind = 'permission_denied' | 'generic';

export interface UserFacingError {
  kind: UserFacingErrorKind;
  /** 解析后的可读摘要；权限场景由 permissionErrorMessage 再转换成业务语言。 */
  message: string;
  code?: string;
  resourceType?: string;
  resourceKey?: string;
}

type JsonRecord = Record<string, unknown>;

const RESOURCE_TYPE_LABELS: Record<string, string> = {
  AGENT: '智能体',
  SKILL: '技能',
  PROMPT: 'Prompt',
  MODEL: '模型',
  WORKFLOW: '工作流',
  TOOL: '工具',
  TOOL_GROUP: '工具组',
  MCP: 'MCP 服务',
  MIDDLEWARE: '中间件',
  CHANNEL: '渠道',
  ENVIRONMENT: '环境',
  SCHEDULE: '定时任务',
};

/** 把网络/API 异常归一化。 */
export function userFacingErrorFromCause(cause: unknown): UserFacingError {
  if (cause instanceof Error) {
    const detail = (cause as { detail?: unknown }).detail;
    return normalize(cause.message, detail);
  }
  if (typeof cause === 'string') return normalize(cause, null);
  const record = asRecord(cause);
  return normalize(
    firstString([record], 'message') ?? firstString([record], 'error') ?? '操作失败',
    record,
  );
}

/** 把后端 error 帧的数据归一化。 */
export function userFacingErrorFromFrame(data: JsonRecord): UserFacingError {
  return normalize(
    firstString([data], 'message') ?? firstString([data], 'error') ?? '操作失败',
    data,
  );
}

/** 页面 toast、表单错误行使用的单句文案。 */
export function userFacingErrorMessage(cause: unknown): string {
  const failure = userFacingErrorFromCause(cause);
  return failure.kind === 'permission_denied'
    ? permissionErrorMessage(failure)
    : failure.message || '操作失败，请稍后重试';
}

/** 权限拒绝的面向用户说明，不暴露 AGENT/xxx 这类内部资源键。 */
export function permissionErrorMessage(failure: UserFacingError): string {
  const type = (failure.resourceType ?? '').toUpperCase();
  const label = RESOURCE_TYPE_LABELS[type];
  if (label) {
    return `当前账号没有访问该${label}的权限，请联系管理员开通后再试。`;
  }
  return '当前账号没有执行该操作的权限，请联系管理员开通后再试。';
}

function normalize(message: string, detail: unknown): UserFacingError {
  const detailRecord = asRecord(detail);
  const messageRecord = parsePayload(message);
  const nestedDetail = asRecord(detailRecord?.detail) ?? asRecord(messageRecord?.detail);
  const candidates = [detailRecord, messageRecord, nestedDetail].filter(
    (item): item is JsonRecord => item !== null,
  );

  const errorText = firstString(candidates, 'error');
  const code = firstString(candidates, 'code');
  const resourceType = firstString(candidates, 'resourceType');
  const resourceKey = firstString(candidates, 'resourceKey');
  const readable = errorText
    ?? firstString([detailRecord], 'message')
    ?? unwrapSseMessage(message)
    ?? message
    ?? '操作失败';
  const permissionDenied = code === 'RESOURCE_ACCESS_DENIED'
    || code === 'PLATFORM_PERMISSION_DENIED'
    || readable.includes('没有资源访问权限')
    || readable.includes('缺少平台操作权限')
    || /缺少权限[:：]/.test(readable);

  return {
    kind: permissionDenied ? 'permission_denied' : 'generic',
    message: readable,
    ...(code ? { code } : {}),
    ...(resourceType ? { resourceType } : {}),
    ...(resourceKey ? { resourceKey } : {}),
  };
}

/**
 * 解析对象或协议文本。响应既可能是纯 JSON，也可能是 SSE 的 `data:` 行；
 * 多行 data 按 SSE 规范拼成一段 JSON。
 */
function parsePayload(value: unknown): JsonRecord | null {
  const existing = asRecord(value);
  if (existing) return existing;
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw) return null;

  const candidates: string[] = [];
  if (raw.startsWith('data:')) {
    const data = raw
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n')
      .trim();
    if (data) candidates.push(data);
  }
  candidates.push(raw);

  for (const candidate of candidates) {
    try {
      const record = asRecord(JSON.parse(candidate));
      if (record) return record;
    } catch {
      // 不是 JSON 就继续按普通错误文本处理。
    }
  }
  return null;
}

function unwrapSseMessage(value: string): string | null {
  const parsed = parsePayload(value);
  if (!parsed) return null;
  return firstString([parsed], 'error') ?? firstString([parsed], 'message') ?? null;
}

function asRecord(value: unknown): JsonRecord | null {
  return typeof value === 'object' && value !== null
    ? value as JsonRecord
    : null;
}

function firstString(records: Array<JsonRecord | null>, key: string): string | undefined {
  for (const record of records) {
    const value = record?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}
