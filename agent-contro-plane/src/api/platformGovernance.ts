import { ApiError, apiResponse } from '@/lib/apiClient';
import { authHeaders, redirectToLogin, renewSession } from '@/lib/auth';

export type AgentPermissionType = 'menu' | 'button' | 'api';

export interface AgentMember {
  userId: number;
  username: string;
  displayName: string;
  globalRole: string;
  status: number;
  roleCodes: string[];
  permissions: string[];
}

export interface AgentPermission {
  id: number;
  platform: 'agent';
  code: string;
  name: string;
  type: AgentPermissionType;
  parentId: number | null;
  sort: number;
  builtIn: boolean;
  status: number;
}

export interface AgentRole {
  id: number;
  platform: 'agent';
  code: string;
  name: string;
  description: string | null;
  builtIn: boolean;
  status: number;
  permissions: AgentPermission[];
}

export type DataRoleResourceType =
  | 'AGENT'
  | 'PROMPT'
  | 'SKILL'
  | 'MCP'
  | 'TOOL'
  | 'MIDDLEWARE'
  | 'MODEL'
  | 'WORKFLOW'
  | 'CHANNEL'
  | 'ENVIRONMENT'
  | 'TOOL_GROUP'
  | 'SCHEDULE';

export interface DataRoleResourceRef {
  resourceType: DataRoleResourceType;
  resourceKey: string;
}

export interface DataRole {
  roleKey: string;
  displayName: string;
  description: string | null;
  enabled: boolean;
  resources: DataRoleResourceRef[];
  userIds: number[];
  createdAtMs: number;
  updatedAtMs: number;
  createdBy: string | null;
  updatedBy: string | null;
}

export interface DataRoleUpsert {
  roleKey: string;
  displayName: string;
  description: string;
  enabled: boolean;
  resources: DataRoleResourceRef[];
  userIds: number[];
}

export interface DataRoleResourceOption extends DataRoleResourceRef {
  displayName: string;
  description: string | null;
  status: string | null;
  ownerId: string | null;
  defaultVisible: boolean;
  source: 'DATABASE' | 'CODE_SCAN';
}

export interface DataRolePage {
  items: DataRole[];
  total: number;
  page: number;
  size: number;
}

export interface ToolApprovalTool {
  toolCallId: string;
  name: string;
  input: unknown;
  state: string | null;
}

export type ToolApprovalDecisionLabel = 'APPROVED' | 'REJECTED' | 'PARTIAL';

export interface ToolApprovalDecisionView {
  toolCallId: string;
  toolName: string;
  approved: boolean;
  applyToolRule: boolean;
}

export interface ToolApproval {
  confirmationId: string;
  agentId: string;
  sessionId: string;
  userId: string;
  targetAgentName?: string | null;
  targetSessionId?: string | null;
  approvalMode: 'SELF' | 'ADMIN';
  replyId: string;
  tools: ToolApprovalTool[];
  createdAtMs: number;
  expiresAtMs: number;
  status: 'PENDING' | 'CONSUMED' | 'EXPIRED';
  decision: ToolApprovalDecisionLabel | null;
  decisions: ToolApprovalDecisionView[];
  decisionBy: string | null;
  decisionAtMs: number | null;
  decisionNote: string | null;
  consumeMode: 'USER' | 'APPROVAL' | null;
  resumeStatus:
    | 'NOT_STARTED'
    | 'SCHEDULED'
    | 'RUNNING'
    | 'COMPLETED'
    | 'WAITING_APPROVAL'
    | 'FAILED'
    | 'CANCELLED';
  resumeError: string | null;
  resumeStartedAtMs: number | null;
  resumeCompletedAtMs: number | null;
}

export interface ToolApprovalDecisionResult {
  confirmationId: string;
  status: 'ACCEPTED';
  decision: ToolApprovalDecisionLabel;
  resumeStatus: 'SCHEDULED';
  message: string;
}

interface R<T> {
  code: number;
  msg: string;
  data: T;
}

const IAM_BASE = (import.meta.env.VITE_IAM_BASE ?? '').trim().replace(/\/+$/, '');

async function iamJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await iamFetch(path, init, true);
  return parseIamResponse<T>(response);
}

async function iamFetch(path: string, init: RequestInit | undefined, allowRenew: boolean): Promise<Response> {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(authHeaders())) headers.set(key, value);
  if (init?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetch(`${IAM_BASE}${path}`, { ...init, headers });
  if (response.status === 401 && allowRenew) {
    const renewed = await renewSession();
    if (renewed) return iamFetch(path, init, false);
  }
  if (response.status === 401) redirectToLogin();
  return response;
}

async function parseIamResponse<T>(response: Response): Promise<T> {
  const text = await response.text();
  const contentType = response.headers.get('Content-Type') ?? '';
  if (contentType.includes('text/html')) {
    throw new ApiError('IAM 接口返回了 HTML 页面，请检查 /iam 开发代理', response.status);
  }
  if (!response.ok) {
    throw new ApiError(readError(text) ?? statusFallback(response.status), response.status);
  }
  let body: R<T>;
  try {
    body = JSON.parse(text) as R<T>;
  } catch {
    throw new ApiError('IAM 响应不是合法 JSON', response.status);
  }
  if (body.code !== 0) {
    throw new ApiError(body.msg || `请求失败 (code=${body.code})`, response.status);
  }
  return body.data;
}

function statusFallback(status: number): string {
  if (status === 401) return '未登录或登录已过期，请重新登录';
  if (status === 403) return '无权限执行该操作';
  return `请求失败 (${status})`;
}

function readError(text: string): string | null {
  try {
    const body = JSON.parse(text) as { msg?: unknown; message?: unknown; error?: unknown };
    for (const value of [body.msg, body.message, body.error]) {
      if (typeof value === 'string' && value) return value;
    }
  } catch {
    if (text && text.length < 400) return text;
  }
  return null;
}

export const platformGovernanceApi = {
  listMembers(): Promise<AgentMember[]> {
    return iamJson<AgentMember[]>('/iam/members?platform=agent');
  },

  listRoles(): Promise<AgentRole[]> {
    return iamJson<AgentRole[]>('/iam/roles?platform=agent');
  },

  listDataRolesPage(query: { keyword?: string; page?: number; size?: number } = {}): Promise<DataRolePage> {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    }
    const suffix = params.size > 0 ? `?${params.toString()}` : '';
    return apiResponse(`/api/data-roles${suffix}`).then(
      (response) => response.json() as Promise<DataRolePage>,
    );
  },

  listDataRoleResources(): Promise<DataRoleResourceOption[]> {
    return apiResponse('/api/data-roles/resources').then(
      (response) => response.json() as Promise<DataRoleResourceOption[]>,
    );
  },

  createDataRole(input: DataRoleUpsert): Promise<DataRole> {
    return apiResponse('/api/data-roles', {
      method: 'POST',
      body: JSON.stringify(input),
    }).then((response) => response.json() as Promise<DataRole>);
  },

  updateDataRole(roleKey: string, input: DataRoleUpsert): Promise<DataRole> {
    return apiResponse(`/api/data-roles/${encodeURIComponent(roleKey)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }).then((response) => response.json() as Promise<DataRole>);
  },

  deleteDataRole(roleKey: string): Promise<void> {
    return apiResponse(`/api/data-roles/${encodeURIComponent(roleKey)}`, {
      method: 'DELETE',
    }).then(() => undefined);
  },

  listToolApprovals(): Promise<ToolApproval[]> {
    return apiResponse('/api/tool-approvals').then((response) => response.json() as Promise<ToolApproval[]>);
  },

  listPendingConfirmations(): Promise<ToolApproval[]> {
    return apiResponse('/api/chat-confirmations/pending')
      .then((response) => response.json() as Promise<ToolApproval[]>);
  },

  async decideSelfConfirmation(
    confirmationId: string,
    decisions: Array<{ toolCallId: string; approved: boolean; applyToolRule?: boolean }>,
    note?: string,
  ): Promise<ToolApprovalDecisionResult> {
    const response = await apiResponse(
      `/api/chat-confirmations/${encodeURIComponent(confirmationId)}/decision`,
      {
        method: 'POST',
        body: JSON.stringify({ decisions, note }),
      },
    );
    return response.json() as Promise<ToolApprovalDecisionResult>;
  },

  async decideToolApproval(
    confirmationId: string,
    decisions: Array<{ toolCallId: string; approved: boolean; applyToolRule?: boolean }>,
    note?: string,
  ): Promise<ToolApprovalDecisionResult> {
    const response = await apiResponse(`/api/tool-approvals/${encodeURIComponent(confirmationId)}/decision`, {
      method: 'POST',
      body: JSON.stringify({ decisions, note }),
    });
    return response.json() as Promise<ToolApprovalDecisionResult>;
  },
};
