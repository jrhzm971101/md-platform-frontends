/*
 * 会话回放的映射单测。
 *
 * 这里只测"后端消息 → 页面的一轮轮对话"这一层纯函数：
 * 它不碰网络、不碰组件，是回放里唯一有可能悄悄出错的地方
 * （角色漏了一种、思考被错误地默认展开、工具名挂错了字段）。
 *
 * 取数与端到端渲染由 routes.smoke.test.ts 承担 —— 那边把页面真挂起来，
 * 验的是"点了历史会话，消息真的出现在页面上"。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { StateMessage } from '@/api/state';
import type { ChatArtifact } from './model';

const historyApi = vi.hoisted(() => ({
  resolve: null as null | ((agentId: string) => Promise<string | null>),
  messages: null as null | ((
    table: string,
    slotId: string,
    limit?: number,
    offset?: number,
    before?: string,
  ) => Promise<StateMessage[]>),
  artifacts: [] as ChatArtifact[],
  archived: [] as StateMessage[],
}));

vi.mock('@/api/state', () => ({
  fetchStateTable: (agentId: string) => historyApi.resolve!(agentId),
  fetchStateMessages: (
    table: string,
    slotId: string,
    limit?: number,
    offset?: number,
    before?: string,
  ) => historyApi.messages!(table, slotId, limit, offset, before),
}));

vi.mock('./api', () => ({
  fetchChatArtifacts: () => Promise.resolve(historyApi.artifacts),
}));

vi.mock('@/api/sessions', () => ({
  fetchArchivedMessages: () => Promise.resolve(historyApi.archived),
}));

import { loadConversationPage, resolveStateTable, toChatTurns } from './history';

/** 只写关心的字段，其余按"框架给出的空值"补上。 */
function msg(partial: Partial<StateMessage>): StateMessage {
  return { role: 'USER', text: '', thinking: '', tools: [], timestamp: '', ...partial };
}

beforeEach(() => {
  historyApi.resolve = async () => null;
  historyApi.messages = async () => [];
  historyApi.artifacts = [];
  historyApi.archived = [];
});

describe('会话回放取数', () => {
  it('只按当前 agent 解析一张状态表，不拉全库状态表总览', async () => {
    const resolvedAgents: string[] = [];
    const messageCalls: unknown[][] = [];
    historyApi.resolve = async (agentId) => {
      resolvedAgents.push(agentId);
      return 'e2_teroubleshooting_agent';
    };
    historyApi.messages = async (...args) => {
      messageCalls.push(args);
      return [
        msg({ role: 'USER', text: '继续排查', messageId: 'm2' }),
        msg({ role: 'ASSISTANT', text: '已定位', messageId: 'm3' }),
      ];
    };

    const page = await loadConversationPage(
      'e2_teroubleshooting_agent',
      'admin',
      'console-21009baa',
      { limit: 40 },
    );

    expect(resolvedAgents).toEqual(['e2_teroubleshooting_agent']);
    expect(messageCalls).toEqual([[
      'e2_teroubleshooting_agent',
      'admin:console-21009baa',
      40,
      undefined,
      undefined,
    ]]);
    expect(page.turns.map((turn) => turn.text)).toEqual(['继续排查', '已定位']);
  });

  it('agent 没有已创建的状态表时直接返回空历史，不请求消息接口', async () => {
    const messages = vi.fn(historyApi.messages!);
    historyApi.messages = messages;

    const table = await resolveStateTable('plain_agent');
    const page = await loadConversationPage('plain_agent', 'admin', 'console-empty');

    expect(table).toBeNull();
    expect(page.turns).toEqual([]);
    expect(messages).not.toHaveBeenCalled();
  });

  it('已有归档时直接读归档，不再解析或读取可变 AgentState.context', async () => {
    const resolve = vi.fn(historyApi.resolve!);
    const messages = vi.fn(historyApi.messages!);
    historyApi.resolve = resolve;
    historyApi.messages = messages;
    historyApi.archived = [
      msg({ role: 'USER', text: '历史问题', messageId: 'arc-u', turnId: 'turn-1' }),
      msg({ role: 'ASSISTANT', text: '历史最终回答', messageId: 'arc-a', turnId: 'turn-1' }),
    ];

    const page = await loadConversationPage('demo', 'u1', 'console-7b92ed3a', { limit: 40 });

    expect(page.turns.map((turn) => turn.text)).toEqual(['历史问题', '历史最终回答']);
    expect(resolve).not.toHaveBeenCalled();
    expect(messages).not.toHaveBeenCalled();
  });
});

describe('会话消息 → 对话轮次', () => {
  it('只认 USER 与 ASSISTANT，工具与系统消息不进对话', () => {
    const turns = toChatTurns([
      msg({ role: 'SYSTEM', text: '你是某某助手' }),
      msg({ role: 'USER', text: '你好' }),
      msg({ role: 'ASSISTANT', text: '在的' }),
      msg({ role: 'TOOL', text: '工具返回的一大段' }),
    ]);

    expect(turns.map((t) => t.role)).toEqual(['user', 'assistant']);
    expect(turns.map((t) => t.text)).toEqual(['你好', '在的']);
    // 工具结果的正文一个字都不该漏进来
    expect(turns.map((t) => t.text).join('')).not.toContain('工具返回');
  });

  it('思考与正文分开存，且历史里的思考默认是收起的', () => {
    const [turn] = toChatTurns([
      msg({ role: 'ASSISTANT', thinking: '先想一下', text: '答案在这' }),
    ]);

    expect(turn.thinking).toBe('先想一下');
    expect(turn.text).toBe('答案在这');
    /*
     * 收起 + 视作"用户已手动动过"：一条跑了几十轮的长会话全展开能滚出好几屏，
     * 而且那套自动展开 / 收起的规则只服务于正在流式的那条消息。
     */
    expect(turn.thinkingOpen).toBe(false);
    expect(turn.thinkingTouched).toBe(true);
  });

  it('工具名挂在 activity 上，超过三个只报个数', () => {
    const [one] = toChatTurns([
      msg({ role: 'ASSISTANT', text: '查完了', tools: ['workday-query'] }),
    ]);
    expect(one.activity).toBe('');
    expect(one.processNotes).toEqual(['调用过 workday-query']);

    const [three] = toChatTurns([
      msg({ role: 'ASSISTANT', text: '查完了', tools: ['a', 'b', 'c'] }),
    ]);
    expect(three.processNotes).toEqual(['调用过 a、b、c']);

    const [many] = toChatTurns([
      msg({ role: 'ASSISTANT', text: '查完了', tools: ['a', 'b', 'c', 'd', 'e'] }),
    ]);
    expect(many.processNotes).toEqual(['调用过 a、b、c 等 5 个工具']);
  });

  it('只有工具调用的消息留一行提示；三个字段全空的才丢掉', () => {
    const turns = toChatTurns([
      msg({ role: 'USER', text: '帮我查' }),
      // 有工具名 → 保留：那一行"调用过 search"就是这一轮唯一的痕迹
      msg({ role: 'ASSISTANT', tools: ['search'] }),
      // 正文、思考、工具都空 → 丢掉。留着就是一个纯空气泡
      msg({ role: 'ASSISTANT' }),
      msg({ role: 'ASSISTANT', text: '查到了' }),
    ]);

    expect(turns).toHaveLength(3);
    expect(turns[1].text).toBe('');
    expect(turns[1].activity).toBe('');
    expect(turns[1].processNotes).toEqual(['调用过 search']);
    expect(turns[2].text).toBe('查到了');
  });

  it('用户消息的图片/文档附件在历史上仍挂回原消息', () => {
    const turns = toChatTurns([
      msg({
        role: 'USER',
        text: '看一下方案',
        attachments: [{
          id: 'doc-1',
          type: 'DOCUMENT',
          name: '跑批自动化二阶段设计方案.md',
          mimeType: 'text/markdown',
          sizeBytes: 1280,
          url: 'https://tos.example/signed',
          available: true,
        }],
      }),
    ]);

    expect(turns[0].attachments).toEqual([{
      id: 'doc-1',
      type: 'DOCUMENT',
      name: '跑批自动化二阶段设计方案.md',
      mimeType: 'text/markdown',
      sizeBytes: 1280,
      url: 'https://tos.example/signed',
      available: true,
    }]);
  });

  it('轮次 id 唯一、状态是已完成、不带 runId', () => {
    const turns = toChatTurns([
      msg({ role: 'USER', text: '一' }),
      msg({ role: 'ASSISTANT', text: '二' }),
      msg({ role: 'USER', text: '三' }),
      msg({ role: 'ASSISTANT', text: '四' }),
    ]);

    expect(new Set(turns.map((t) => t.id)).size).toBe(turns.length);
    expect(turns.every((t) => t.status === 'done')).toBe(true);
    /*
     * 历史轮次刻意不给 runId：它对应的是一次提问，而回放里一条 assistant 消息
     * 未必等于一次提问（一次提问里模型可能分多条消息）。硬塞一个坐标会让人
     * 点进一条不相干的链路。
     */
    expect(turns.every((t) => t.runId === '')).toBe(true);
  });

  it('按服务端 turnId 把文件恢复到该 Turn 最后一条 Assistant 消息', () => {
    const artifact: ChatArtifact = {
      artifactId: 'art-1',
      turnId: 'turn-1',
      fileName: '清单.csv',
      mimeType: 'text/csv; charset=utf-8',
      sizeBytes: 120,
      sha256: 'abc',
      status: 'READY',
      downloadUrl: '/api/agents/demo/chat/artifacts/art-1/download',
    };
    const turns = toChatTurns([
      msg({ role: 'USER', text: '导出', turnId: 'turn-1' }),
      msg({ role: 'ASSISTANT', text: '', tools: ['artifact-export-csv'], turnId: 'turn-1' }),
      msg({ role: 'ASSISTANT', text: '已生成', turnId: 'turn-1' }),
    ], [artifact]);

    expect(turns[1].artifacts).toBeUndefined();
    expect(turns[2].artifacts).toEqual([artifact]);
  });
});
