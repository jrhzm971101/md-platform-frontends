/*
 * 对话的领域模型。
 *
 * 与 features/traces 的分工：那边描述「一次执行是怎么跑的」（观测），
 * 这边描述「我说了什么、它回了什么」（使用）。两者都从 agent 的事件流来，
 * 但一个要画调用树、一个要拼文本，字段没有任何交集，所以不共用类型。
 */

/**
 * 后端帧类型词表 —— 与 md-agent-platform 的 ChatStreamEvent 常量逐条对应。
 * 这里写死而不是用 string，是为了让 switch 分支漏一个时编译期就报出来。
 */
export type ChatFrameType =
  | 'run'
  | 'delta'
  | 'thinking'
  | 'tool'
  | 'tool_action'
  | 'subagent_progress'
  | 'confirm'
  | 'artifact'
  | 'final'
  | 'done'
  | 'error';

/** 一帧。data 里放什么由 type 决定，各分支见 features/chat/api.ts 的注释。 */
export interface ChatFrame {
  type: ChatFrameType;
  data: Record<string, unknown>;
}

export interface PendingToolConfirmation {
  toolCallId: string;
  name: string;
  input: Record<string, unknown>;
  state: string | null;
}

export interface ChatConfirmation {
  confirmationId: string;
  replyId: string;
  approvalMode: 'SELF' | 'ADMIN';
  tools: PendingToolConfirmation[];
  expiresAtMs: number;
}

export interface ToolConfirmationDecision {
  toolCallId: string;
  approved: boolean;
  /** 允许时是否把“始终允许该工具”写入用户权限状态。 */
  applyToolRule?: boolean;
}

export type ChatAttachmentType = 'IMAGE' | 'DOCUMENT';

/** 随用户消息提交的图片或文档；data 为不含 data: 前缀的 Base64。 */
export interface ChatAttachment {
  id: string;
  type: ChatAttachmentType;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** 当前页面刚发送的附件使用 Base64；历史回放通常没有它。 */
  data?: string;
  /** 历史附件由服务端临时签发的对象存储 URL。 */
  url?: string | null;
  /** 历史附件读取链接过期时间；实时附件为空。 */
  expiresAtMs?: number | null;
  /** 元数据仍存在但对象正文不可读时为 false。 */
  available?: boolean;
}

/** Assistant 已生成并保存到平台的文件。与用户上传的 ChatAttachment 是两套模型。 */
export interface ChatArtifact {
  artifactId: string;
  turnId: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  status: 'READY' | 'EXPIRED' | 'DELETED';
  downloadUrl?: string;
  expiresAtMs?: number | null;
}

/** Harness 的一步公开行动：标题面向用户，详情收纳具体工具。 */
export interface ExecutionStep {
  id: string;
  title: string;
  details: ExecutionDetail[];
  /** 这一步实际执行过的全部工具调用数；details 只保留关键项，其余折叠。 */
  operationCount?: number;
  /** task = 主流程阶段；subagent = 子 Agent 汇总阶段。 */
  kind?: 'task' | 'subagent';
  status: 'running' | 'done' | 'error' | 'cancelled';
  /** 当前正在发生的一句话动作，折叠时也能看到。 */
  activity?: string;
  /** 步骤详情下拉框是否展开。 */
  open: boolean;
}

export interface ExecutionDetail {
  id: string;
  kind: 'tool' | 'subagent';
  summary: string;
  status: 'running' | 'success' | 'error' | 'cancelled';
}

/** 一轮对话里的一条消息。assistant 那条是「边收边长」的，所以带状态。 */
export interface ChatTurn {
  id: string;
  role: 'user' | 'assistant';
  /** 这一轮是否按 Harness 公开行动轨迹展示；创建时固化，避免流式期间切换 Agent 串模式。 */
  harness?: boolean;
  /** 已经到达的正文：由 delta 帧顺序拼接而成，不做任何重排或去重。 */
  text: string;
  /** 思考增量，与正文分开存。页面默认不展示，但留着便于以后折叠显示。 */
  thinking: string;
  /**
   * 思考区是不是展开的。
   *
   * 初值 false：思考是低亮度旁注，只保留入口，不把排查文字直接铺满主阅读区。
   * 用户主动展开后才展示全文。
   */
  thinkingOpen: boolean;
  /**
   * 用户是否手动点过思考区的折叠头。
   *
   * 点过之后自动展开 / 收起一律让位。用户刚手动展开又被页面自动收回去，
   * 那种「点了没用」的感觉比自动收起本身更糟 —— 所以要多记一个「他动过手了」。
   */
  thinkingTouched: boolean;
  /** 进行中的动作提示（如「正在调用 k8s_check」）；空串表示当前没有动作。 */
  activity: string;
  /**
   * 当前正文是否已经被 OnAgent 的 final 帧确认。
   *
   * 同步流里的 delta 只能说明“模型正在吐字”，不保证是最终答案：它也可能只是
   * 调用工具前的说明。未确认的正文用低亮度临时样式，final 到达后才恢复正常字重。
   */
  finalized?: boolean;
  /** 中间过程摘要；只保存几行短说明，完整排查去执行链路页看。 */
  processNotes?: string[];
  /** 是否展开低亮度过程摘要；默认收起，避免和最终结论抢注意力。 */
  processOpen?: boolean;
  /** Harness 的步骤化公开过程。 */
  executionSteps?: ExecutionStep[];
  /** 本轮实际产生的步骤总数；executionSteps 只保留最近 MAX_HARNESS_STEPS 个节点。 */
  executionStepCount?: number;
  /** 被折叠掉的最早步骤数；页面用它与 executionSteps 的下标合成真实序号。 */
  executionStepsOmitted?: number;
  /** 完成后总过程是否展开；默认收起为“用时”标签。 */
  executionOpen?: boolean;
  /** 本轮总耗时，来自 done 帧。 */
  executionElapsedMs?: number;
  /** run 开始时间，执行中用于实时累计总耗时。 */
  executionStartedAtMs?: number;
  /**
   * 这次提问对应的一次执行（run）的 id；空串表示还没收到 run 帧。
   *
   * 后端在受理请求时就定下它并随首帧回执，中间件用的是同一个值，
   * 所以它直接就是执行链路详情页的地址参数 —— 页面上「去看这条是怎么跑的」不用再做查询。
   * 只挂在 assistant 那条上：run 是 agent 的一次执行，用户消息本身没有。
   */
  runId: string;

  /**
   * 确认 / 管理员审批恢复后，后端为后续执行生成的 runId。
   *
   * <p>首次请求的 runId 留在 {@link runId} 里，恢复执行是另一条 run；页面的
   * 「执行链路」入口优先指向这条继续执行链路，才能看到批准之后真正执行了什么。
   */
  continuationRunId?: string;
  /** 当前轮是否正在由外部（管理员审批）恢复执行，用于页面接管轮询与状态展示。 */
  externalApproval?: boolean;

  /**
   * streaming = 正在执行；stopping = 已提交取消、等待执行方退出；
   * awaiting = 等待工具确认；cancelled = 执行方已确认停止。
   */
  status: 'streaming' | 'stopping' | 'awaiting' | 'cancelled' | 'done' | 'error';
  /** 失败摘要；status 不是 error 时为空串。 */
  error: string;
  /** 结构化失败信息，供页面按错误类型选择更友好的展示方式。 */
  failure?: import('./failure').ChatFailure;
  /** 当前待确认批次；确认提交或恢复后清空。 */
  confirmation?: ChatConfirmation | null;
  /** 服务端稳定 Turn；旧历史消息可能没有。 */
  turnId?: string;
  /** 挂在这条 Assistant 回答下的平台文件。 */
  artifacts?: ChatArtifact[];
  /** 后台审批等不随当前 SSE 返回的轻量提示，不属于模型正文。 */
  notice?: string;
  /** 用户消息附带的图片和文档；助手消息为空。 */
  attachments?: ChatAttachment[];
}

/** 一个 agent 当前在前端持有的会话状态。 */
export interface ChatConversation {
  agentId: string;
  sessionId: string;
  userId: string;
  turns: ChatTurn[];
  sending: boolean;
  loadingHistory: boolean;
  loadingEarlier: boolean;
  restoring: boolean;
  hasMoreHistory: boolean;
  historyOffset: number;
  oldestHistoryMessageId: string;
  error: string;
}

const FRAME_TYPES: readonly string[] = [
  'run', 'delta', 'thinking', 'tool', 'tool_action', 'subagent_progress',
  'confirm', 'artifact', 'final', 'done', 'error',
];

/** 词表外的帧一律丢弃：前后端版本错位时，宁可少渲染一帧，也不要渲染出乱码。 */
export function isChatFrameType(value: unknown): value is ChatFrameType {
  return typeof value === 'string' && FRAME_TYPES.includes(value);
}

/**
 * 控制台自己的用户标识 —— 页面对话默认以这个身份发起。
 *
 * 为什么不干脆不传、让后端填默认值：后端按 (userId, sessionId) 两维分区记忆
 * （状态存储里两者拼成同一个键，userId 不同就是另一份上下文）。
 * 前端显式传出去有两个好处：一是「页面发起的对话」与企微 / 飞书来的天然分开，
 * 不会共用同一份记忆；二是这个值会写在 run 帧回执里、显示在页头，
 * 排查时一眼认出这条对话是谁发起的。
 *
 * 与后端 ChatStreamService 的默认用户常量取值一致。等接入登录后，
 * 把这里换成登录用户的 id 即可 —— 调用方传的是「本次请求用哪个用户」，
 * 换数据源不需要改流式解析那一层。
 */
export const CONSOLE_USER_ID = 'console';
