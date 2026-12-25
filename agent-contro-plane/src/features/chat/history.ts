/*
 * 会话回放 —— 在对话页点开一条历史会话时，把它当时的对话内容取回来。
 *
 * <h2>一、数据从哪来</h2>
 * 两个接口，缺一不可：
 * <ol>
 *   <li>{@code GET /api/state/tables/resolve} —— 找到这个 agent 的状态表。表名取
 *       {@code md_agent_runtime.state_table}，为空时回落 agent 名，所以它**不等于**
 *       agentId（改名过的 agent 就是这个差值）。这里只解析单张表，不调用
 *       {@code /api/state/tables} 总览 —— 后者会统计全库所有表，只为打开一条历史
 *       会话付出十几秒并不合理。</li>
 *   <li>{@code GET /api/state/sessions/messages} —— 按 {@code <userId>:<sessionId>}
 *       拿那个会话的完整消息。这个拼法是框架在 MySQL 状态存储里的槽位键，
 *       与 run 表把两段分开存不同（见后端
 *       {@code AgentStateAdminService#slotId} 的注释）。</li>
 * </ol>
 *
 * <h2>二、为什么不是"直接读 run 表"</h2>
 * run 表记的是"这一次执行发生了什么"（耗时、token、成功与否），它没有回答的内容；
 * 回答在状态表里（那是模型下一轮真正会看到的上下文）。会话记录页看的是前者，
 * 这一页要看的是后者 —— 两个页面的数据源天生不同，不是重复实现。
 *
 * <h2>三、为什么不缓存状态表名</h2>
 * 单表解析只读一条 runtime 配置，成本可以忽略；反过来，模块级永久缓存会在 agent
 * 刚发布、刚切表或首次创建状态表后继续返回旧结果。历史会话本来就要读库，少一次
 * 易过期的缓存比省一条索引查询更重要。
 */
import { shallowReactive } from 'vue';
import { fetchStateMessages, fetchStateTable, type StateMessage } from '@/api/state';
import { fetchArchivedMessages } from '@/api/sessions';
import { fetchChatArtifacts } from './api';
import type { ChatArtifact, ChatTurn } from './model';

export const CHAT_HISTORY_PAGE_SIZE = 40;

export interface ConversationPageOptions {
  limit?: number;
  offset?: number;
  beforeMessageId?: string;
  idOffset?: number;
}

export interface ConversationPage {
  turns: ChatTurn[];
  hasMore: boolean;
  oldestMessageId: string | null;
  messageCount: number;
}

/**
 * 这个 agent 的状态表名；没有则 null。
 *
 * <p>后端按 agent 只查一条 runtime 记录，并确认对应状态表已经创建。这里不再缓存：
 * 表名会随 agent 发布 / 状态表首次创建而变化，而解析本身很轻。
 */
export async function resolveStateTable(agentId: string): Promise<string | null> {
  return fetchStateTable(agentId);
}

/**
 * 取一条会话的对话内容。
 *
 * <p>没有状态表时返回空数组而不是抛错：那不是故障，是"这个 agent 没开状态存储"，
 * 页面据此显示一句"没有可回放的上下文"就行 —— 把配置问题渲染成一个红色报错，
 * 只会让人以为系统坏了。
 */
export async function loadConversation(
  agentId: string,
  userId: string,
  sessionId: string,
): Promise<ChatTurn[]> {
  const page = await loadConversationPage(agentId, userId, sessionId);
  return page.turns;
}

export async function loadConversationPage(
  agentId: string,
  userId: string,
  sessionId: string,
  options: ConversationPageOptions = {},
): Promise<ConversationPage> {
  if (!agentId || !userId || !sessionId) {
    return { turns: [], hasMore: false, oldestMessageId: null, messageCount: 0 };
  }
  const offset = Math.max(0, options.offset ?? 0);
  const [archived, artifacts] = await Promise.all([
    fetchArchivedMessages({
      agentId,
      userId,
      sessionId,
      limit: options.limit,
      beforeMessageId: options.beforeMessageId || undefined,
    }).catch(() => []),
    // 文件查询失败不应让整段文字历史消失；文字仍可恢复，下一轮对话仍可继续。
    fetchChatArtifacts(agentId, sessionId).catch(() => []),
  ]);
  let messages = archived;
  /*
   * 归档功能上线前创建的旧会话没有归档记录，首次打开仍从 AgentState 回放。
   * 旧会话下一次继续对话时，后端会先迁移当前可见尾部；一旦已有归档，页面不再读可变 context。
   */
  if (messages.length === 0) {
    const table = await resolveStateTable(agentId);
    if (!table) {
      return { turns: [], hasMore: false, oldestMessageId: null, messageCount: 0 };
    }
    messages = await fetchStateMessages(
      table,
      `${userId}:${sessionId}`,
      options.limit,
      offset > 0 ? offset : undefined,
      options.beforeMessageId || undefined,
    );
  }
  return {
    turns: toChatTurns(messages, artifacts, options.idOffset ?? offset),
    hasMore: options.limit !== undefined && messages.length >= options.limit,
    oldestMessageId: messages[0]?.messageId ?? null,
    messageCount: messages.length,
  };
}

/**
 * 后端消息 → 页面的一轮轮对话。
 *
 * <h2>只认 USER / ASSISTANT 两种角色</h2>
 * TOOL 是工具结果（约定后端不返回，真返回了也不渲染）、SYSTEM 是系统提示词
 * —— 两者都不是"对话"，画成气泡会让人以为那是模型说的话。
 *
 * <h2>为什么工具名放进折叠的 processNotes</h2>
 * 历史回放只需要提示“这条回答调用过什么”，不应把工具过程铺成正文。它属于低亮度、
 * 默认收起的过程摘要，和正式答案分开。
 *
 * <h2>id 为什么是 h-N</h2>
 * 新对话的 id 由 useChat 的计数器发（u-N / a-N），两者都只是 v-for 的 key，
 * 只要**同一次列表里唯一**即可。历史轮次整批替换 turns，所以从头编号不会撞。
 */
export function toChatTurns(
  messages: StateMessage[],
  artifacts: ChatArtifact[] = [],
  idOffset = 0,
): ChatTurn[] {
  const turns: ChatTurn[] = [];
  for (const message of messages) {
    const role = (message.role || '').toUpperCase();
    if (role === 'USER') {
      turns.push({
        id: `h-${idOffset + turns.length}`,
        role: 'user',
        text: message.text,
        // 用户那条没有思考过程。两个思考字段给"已收起 + 视作已被动过"，
        // 与 useChat 里新发一条用户消息时的取值保持一致。
        thinking: '',
        thinkingOpen: false,
        thinkingTouched: true,
        activity: '',
        runId: '',
        ...(message.turnId ? { turnId: message.turnId } : {}),
        ...(message.attachments?.length
          ? { attachments: message.attachments.map((attachment) => ({ ...attachment })) }
          : {}),
        status: 'done',
        error: '',
      });
      continue;
    }
    if (role !== 'ASSISTANT') continue;
    // 只有 tool_use 的中间消息（正文与思考都空）不画：那会是一个空气泡。
    // 它带的信息已经在工具名里，而下一条 assistant 消息会连着正文一起出现。
    if (!message.text && !message.thinking && message.tools.length === 0) continue;
    turns.push({
      id: `h-${idOffset + turns.length}`,
      role: 'assistant',
      text: message.text,
      thinking: message.thinking,
      // 历史里的思考一律折叠：一条跑了几十轮的长会话全展开能滚出好几屏，
      // 「想看就点开」比「默认铺满」更合适。thinkingTouched 置位是为了
      // 让它不再被自动展开 / 收起那套规则碰到（那些规则只服务于正在流式的那条）。
      thinkingOpen: false,
      thinkingTouched: true,
      activity: '',
      finalized: true,
      ...(message.tools.length
        ? { processNotes: [toolsHint(message.tools)], processOpen: false }
        : {}),
      // 历史轮次没有对应的 runId：run 是"一次提问"的坐标，而回放里一条 assistant
      // 消息未必等于一次提问（一次提问里模型可能分多条消息、还夹着工具调用）。
      // 硬塞一个坐标比留空更糟 —— 点进去会是一条不相干的链路。
      runId: '',
      ...(message.turnId ? { turnId: message.turnId } : {}),
      status: 'done',
      error: '',
    });
  }
  const byTurn = new Map<string, ChatArtifact[]>();
  for (const artifact of artifacts) {
    const group = byTurn.get(artifact.turnId) ?? [];
    group.push(artifact);
    byTurn.set(artifact.turnId, group);
  }
  for (const [turnId, files] of byTurn) {
    // 工具调用可能让一个 Turn 落多条 Assistant 消息；文件挂到最后一条完整回答。
    for (let i = turns.length - 1; i >= 0; i -= 1) {
      if (turns[i].role === 'assistant' && turns[i].turnId === turnId) {
        turns[i].artifacts = files;
        break;
      }
    }
  }
  return turns.map((turn) => shallowReactive(turn));
}

/** 工具名清单 → 一行提示。超过三个只报个数，否则这一行会比正文还长。 */
function toolsHint(tools: string[]): string {
  if (tools.length === 0) return '';
  const head = tools.slice(0, 3).join('、');
  return tools.length > 3 ? `调用过 ${head} 等 ${tools.length} 个工具` : `调用过 ${head}`;
}
