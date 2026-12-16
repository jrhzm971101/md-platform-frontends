/*
 * 工具审批结果同步。
 *
 * <p>审批中心在另一个页面（甚至另一个标签页）批准请求后，原对话页不需要用户
 * 手动刷新：同窗口的 CustomEvent 负责即时通知，BroadcastChannel 负责同一浏览器
 * 的其它标签页。跨浏览器 / 跨设备的审批仍由 useChat 的会话轮询兜底。
 */

export interface ToolApprovalResolvedEvent {
  confirmationId: string;
  agentId: string;
  userId: string;
  sessionId: string;
  runId: string;
  status: string;
  output: string;
}

const WINDOW_EVENT = 'md-tool-approval-resolved';
const CHANNEL_NAME = 'md-agent-console-tool-approval';

function isResolvedEvent(value: unknown): value is ToolApprovalResolvedEvent {
  if (typeof value !== 'object' || value === null) return false;
  const event = value as Partial<ToolApprovalResolvedEvent>;
  return typeof event.confirmationId === 'string'
    && typeof event.agentId === 'string'
    && typeof event.userId === 'string'
    && typeof event.sessionId === 'string'
    && typeof event.runId === 'string'
    && typeof event.status === 'string'
    && typeof event.output === 'string';
}

export function publishToolApprovalResolved(event: ToolApprovalResolvedEvent): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<ToolApprovalResolvedEvent>(WINDOW_EVENT, { detail: event }));
  }
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channel.postMessage(event);
    // 给消息队列一次投递机会再关闭，避免部分浏览器在同步 close 时丢掉跨标签通知。
    window.setTimeout(() => channel.close(), 0);
  }
}

export function subscribeToolApprovalResolved(
  handler: (event: ToolApprovalResolvedEvent) => void,
): () => void {
  const onWindowEvent = (raw: Event): void => {
    const detail = (raw as CustomEvent<ToolApprovalResolvedEvent>).detail;
    if (isResolvedEvent(detail)) handler(detail);
  };
  if (typeof window !== 'undefined') {
    window.addEventListener(WINDOW_EVENT, onWindowEvent);
  }

  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(CHANNEL_NAME);
    channel.onmessage = (message: MessageEvent) => {
      if (isResolvedEvent(message.data)) handler(message.data);
    };
  }

  return () => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(WINDOW_EVENT, onWindowEvent);
    }
    channel?.close();
  };
}