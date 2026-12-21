/*
 * 对话的取数 —— 只有一条通道：POST + SSE 流式响应。
 *
 * 为什么没有 mock 分支：
 * 「对话」这件事的价值就在于它真的打到了 agent；给它造一份假回答，
 * 只能测出前端拼字符串对不对，测不出后端、模型、工具任何一环。
 * 所以这一页始终打真后端，连通性问题是它该暴露的信息（页面会直接显示错误）。
 *
 * 为什么是 fetch 而不是原生 EventSource：EventSource 只能发 GET，
 * 消息正文塞进 query 会撞长度上限。代价是要自己切帧 —— 下面 splitSseFrames
 * 就是这件事，它是个纯函数，单测在 sseFrames.test.ts。
 */
import { apiJson, apiResponse, buildUrl } from '@/lib/apiClient';
import type { AgentOption } from '@/api/controlplane/types';
import {
  isChatFrameType,
  type ChatAttachment,
  type ChatArtifact,
  type ChatFrame,
  type ToolConfirmationDecision,
} from './model';

/** 切出来但还没解析的原始帧。 */
export interface RawSseFrame {
  /** event: 行的值；后端会写，但前端以 data 里的 type 为准。 */
  event: string;
  /** data: 行的值（多行 data 用换行拼回）。 */
  data: string;
}

/**
 * 把缓冲区切成完整帧，并交出尾部残帧。
 *
 * <p>为什么必须返回残帧：网络分片不保证在帧边界上断开，
 * 丢掉尾部就会随机吞掉一帧（表现为「回答中间少一段」），而且几乎无法复现。
 */
export function splitSseFrames(buffer: string): { frames: RawSseFrame[]; rest: string } {
  // SSE 规范允许 \r\n / \n / \r 三种换行；统一成 \n 之后只需处理一种分隔
  const normalized = buffer.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const frames: RawSseFrame[] = [];
  let rest = normalized;
  let boundary = rest.indexOf('\n\n');
  while (boundary >= 0) {
    const parsed = parseFrame(rest.slice(0, boundary));
    if (parsed) frames.push(parsed);
    rest = rest.slice(boundary + 2);
    boundary = rest.indexOf('\n\n');
  }
  return { frames, rest };
}

/** 单个帧块 → 原始帧。只有注释（心跳）或没有 data 的块返回 null。 */
function parseFrame(block: string): RawSseFrame | null {
  let event = '';
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    // 空行与以冒号开头的行是注释 —— 心跳帧（:keep-alive）就长这样，天然被忽略
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    let value = colon < 0 ? '' : line.slice(colon + 1);
    // 规范：冒号后若紧跟一个空格，那个空格属于分隔符，不属于值
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') event = value;
    else if (field === 'data') dataLines.push(value);
    // id: / retry: 刻意忽略 —— 本接口不支持续传，记住了反而会以为能续
  }
  if (dataLines.length === 0) return null;
  return { event, data: dataLines.join('\n') };
}

/** 原始帧 → 领域帧。data 不是 JSON、或缺 type / type 不在词表里，都返回 null。 */
export function decodeChatFrame(raw: RawSseFrame): ChatFrame | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.data);
  } catch {
    // 单帧解析失败不能抛出：那会把整条流打断，而前面的文本已经渲染出来了
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const type = (parsed as { type?: unknown }).type;
  if (!isChatFrameType(type)) return null;
  const payload = (parsed as { data?: unknown }).data;
  const data = typeof payload === 'object' && payload !== null
    ? (payload as Record<string, unknown>)
    : {};
  return { type, data };
}

/**
 * 发一轮对话，边收边回调。
 *
 * <p>异常一律往外抛（含 HTTP 非 2xx 与网络中断）：调用方要区分「agent 报错」
 * 与「请求都没发出去」——前者后端会给 error 帧，后者只有这里能发现。
 * 中途中止（AbortError）也照抛，由调用方按「用户自己按了停止」处理。
 */
export async function streamChat(
  agentId: string,
  message: string,
  attachments: ChatAttachment[],
  sessionId: string,
  userId: string,
  onFrame: (frame: ChatFrame) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamSse(
    `/api/agents/${encodeURIComponent(agentId)}/chat`,
    {
      message,
      ...(attachments.length ? {
        parts: attachments.map((attachment) => ({
          id: attachment.id,
          type: attachment.type,
          name: attachment.name,
          mimeType: attachment.mimeType,
          data: attachment.data,
          sizeBytes: attachment.sizeBytes,
        })),
      } : {}),
      ...(sessionId ? { sessionId } : {}),
      ...(userId ? { userId } : {}),
    },
    onFrame,
    signal,
  );
}

/** 提交当前用户的一批工具确认决定，并继续接收同一轮后续 SSE。 */
export async function streamConfirm(
  agentId: string,
  confirmationId: string,
  sessionId: string,
  userId: string,
  decisions: ToolConfirmationDecision[],
  onFrame: (frame: ChatFrame) => void,
  signal?: AbortSignal,
): Promise<void> {
  return streamSse(
    `/api/agents/${encodeURIComponent(agentId)}/confirm`,
    {
      confirmationId,
      sessionId,
      userId,
      decisions,
    },
    onFrame,
    signal,
  );
}

/** 切页或网络断开后，按 runId 重新订阅同一份后台执行流。 */
export async function streamRun(
  agentId: string,
  runId: string,
  onFrame: (frame: ChatFrame) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiResponse(
    buildUrl(`/api/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}/stream`),
    {
      method: 'GET',
      headers: { Accept: 'text/event-stream' },
      signal,
    },
  );
  await consumeSse(response, onFrame);
}

/** 恢复当前会话的平台文件；后端按 JWT/操作者身份校验归属。 */
export async function fetchChatArtifacts(
  agentId: string,
  sessionId: string,
): Promise<ChatArtifact[]> {
  const rows = await apiJson<unknown[]>(
    `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/artifacts`,
  );
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((value) => {
    const item = parseChatArtifact(value);
    return item ? [item] : [];
  });
}

/**
 * 用当前认证客户端取 Blob 再触发下载。
 *
 * 不能用普通 <a href>：原生跳转不会带平台的 Authorization Header，而且下载接口需要
 * 每次重新校验当前主体。Object URL 用完立即释放，避免长会话泄漏页面内存。
 */
export async function downloadChatArtifact(artifact: ChatArtifact): Promise<void> {
  if (!artifact.downloadUrl || artifact.status !== 'READY') {
    throw new Error(artifact.status === 'EXPIRED' ? '文件已过期' : '文件不可下载');
  }
  // 新产物返回 TOS 预签名直链：直接交给浏览器下载，不再经后端 Pod 代理大文件流。
  // 预签名 URL 自带短期授权，且对象上传时已设置 Content-Disposition: attachment。
  if (/^https?:\/\//i.test(artifact.downloadUrl)) {
    const link = document.createElement('a');
    link.href = artifact.downloadUrl;
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
    return;
  }
  const response = await apiResponse(buildUrl(artifact.downloadUrl));
  const blob = await response.blob();
  const fileName = fileNameFromDisposition(
    response.headers.get('Content-Disposition'),
    artifact.fileName,
  );
  const objectUrl = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = objectUrl;
    link.download = fileName;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    link.remove();
  } finally {
    // 部分浏览器在 click 返回后异步启动下载；下一轮事件循环释放 Object URL 更稳，
    // 同时仍能保证长会话不会累积大量 Blob 引用。
    globalThis.setTimeout(() => URL.revokeObjectURL(objectUrl), 0);
  }
}

export function fileNameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const encoded = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(header)?.[1]?.trim();
  if (encoded) {
    try {
      return decodeURIComponent(encoded.replace(/^"|"$/g, ''));
    } catch {
      // 非法百分号编码时回落到 ASCII 文件名。
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(header)?.[1];
  return plain || fallback;
}

export function parseChatArtifact(value: unknown): ChatArtifact | null {
  if (typeof value !== 'object' || value === null) return null;
  const item = value as Record<string, unknown>;
  const artifactId = text(item.artifactId);
  const turnId = text(item.turnId);
  const fileName = text(item.fileName);
  const mimeType = text(item.mimeType);
  const sha256 = text(item.sha256);
  const status = text(item.status);
  if (!artifactId || !turnId || !fileName || !mimeType
      || (status !== 'READY' && status !== 'EXPIRED' && status !== 'DELETED')) {
    return null;
  }
  const sizeBytes = typeof item.sizeBytes === 'number' ? item.sizeBytes : 0;
  const downloadUrl = text(item.downloadUrl);
  return {
    artifactId,
    turnId,
    fileName,
    mimeType,
    sizeBytes,
    sha256,
    status,
    ...(downloadUrl ? { downloadUrl } : {}),
    expiresAtMs: typeof item.expiresAtMs === 'number' ? item.expiresAtMs : null,
  };
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export interface RunExecutionView {
  runId: string;
  agentId: string;
  userId: string;
  sessionId: string;
  status: 'RUNNING' | 'WAITING_APPROVAL' | 'CANCEL_REQUESTED'
    | 'CANCELLED' | 'FAILED' | 'ORPHANED' | 'DONE';
  statusReason: string | null;
  ownerInstance: string;
  cancelRequestedAtMs: number | null;
  leaseExpiresAtMs: number | null;
  terminal: boolean;
  cancellable: boolean;
}

/** 请求服务端停止指定 run；返回持久化后的执行状态。 */
export async function cancelChatRun(
  agentId: string,
  runId: string,
  userId: string,
  reason = '用户点击停止',
): Promise<RunExecutionView> {
  return apiJson<RunExecutionView>(
    `/api/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}/cancel`,
    {
      method: 'POST',
      body: JSON.stringify({ userId, reason }),
    },
  );
}

/** 查询一次 run 的当前执行状态，供页面刷新或补偿轮询使用。 */
export async function fetchRunExecution(
  agentId: string,
  runId: string,
): Promise<RunExecutionView> {
  return apiJson<RunExecutionView>(
    `/api/agents/${encodeURIComponent(agentId)}/runs/${encodeURIComponent(runId)}`,
  );
}

async function streamSse(
  path: string,
  body: Record<string, unknown>,
  onFrame: (frame: ChatFrame) => void,
  signal?: AbortSignal,
): Promise<void> {
  const response = await apiResponse(buildUrl(path), {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { Accept: 'text/event-stream' },
    signal,
  });
  await consumeSse(response, onFrame);
}

async function consumeSse(
  response: Response,
  onFrame: (frame: ChatFrame) => void,
): Promise<void> {
  if (!response.body) throw new Error('对话流没有响应体');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const { frames, rest } = splitSseFrames(buffer);
    buffer = rest;
    for (const raw of frames) {
      const frame = decodeChatFrame(raw);
      if (!frame) continue;
      onFrame(frame);
      /*
       * done 是协议终态。不能继续等 TCP/SSE 连接关闭：
       * 代理、浏览器或服务端任一层晚关连接，页面都会把 sending 一直挂在 true，
       * 表现为回答已经结束但输入框仍禁用、停止按钮也找不到可停止的 streaming 消息。
       */
      if (frame.type === 'done') {
        // 不等待底层连接清理：done 已经代表协议终态，立即返回让调用方释放
        // sending/controller。流取消在后台完成，避免网络栈慢时 SSE 看起来一直不收口。
        void reader.cancel().catch(() => undefined);
        return;
      }
    }
  }
}

/** 下拉里要用的字段；只是列表的一个投影，不是后端的响应形状。 */
export interface ChatAgent {
  /** 运行时 / 路由键 —— 传给接口、放进 URL 的都是它。 */
  name: string;
  /** 展示名 —— 下拉里给人看的是它；缺了它会退回 name（见 fetchChatAgents）。 */
  displayName: string;
  type: string;
}

/**
 * 可对话的 agent 列表。
 *
 * <p><b>必须做一次映射，不能直接声明成后端的响应形状</b>：本页打的是
 * {@code GET /api/agents/options}，返回轻量 {@code AgentOption[]}
 * （agentName / agentType + 是否已装配）。早先这里请求分页列表
 * {@code GET /api/agents}，响应是 {@code {items,total,page,size}}；
 * 把分页对象当数组调用 {@code rows.map} 会直接抛错。
 * 更早还曾直接把它断言成 {@code {name, type}}，于是下拉里两项都是 undefined —— 展开下拉时
 * {@code item.type.toLowerCase()} 会当场抛错，页面被错误边界接住变成白屏，
 * 而"自动选中第一个 agent"也一直是静默失效的（name 是 undefined，
 * 路由参数被当成空值丢掉）。
 *
 * <p>映射放在这一层而不是页面里：调用方只需要"能选的名字 + 类型"，
 * 让它自己从 AgentRow 里挖字段，等于每个消费点都要知道一遍后端的列名。
 */
export async function fetchChatAgents(): Promise<ChatAgent[]> {
  const rows = await apiJson<AgentOption[]>(buildUrl('/api/agents/options'));
  if (!Array.isArray(rows)) {
    throw new Error('Agent 选项接口返回的不是数组');
  }
  // 不在这里按类型过滤：HARNESS 与 REACT 都能被 /api/agents/{id}/chat 调到，
  // 能不能对话由后端 hasAgent 说话，前端多做一次筛选只会让"下拉里没有"变成难查的谜。
  //
  // displayName 用 `|| agentName` 兜底而不是直接用：这一页是"用户随手打开就用"的入口，
  // 数据里的空洞（历史行没回填展示名）不该表现成一个没有名字的下拉项 ——
  // 那会让人以为列表坏了，而不是"这个 agent 少了展示名"。
  return rows
    .filter((row) => row.loaded)
    .map((row) => ({
      name: row.agentName,
      displayName: row.displayName || row.agentName,
      type: row.agentType,
    }));
}
