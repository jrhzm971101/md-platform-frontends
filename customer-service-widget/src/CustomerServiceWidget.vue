<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import MarkdownIt from 'markdown-it';
import {
  authorizedFetch,
  clearCustomerServiceHistory,
  currentUsername,
  hasSession,
} from './auth';

interface RagSearchHit {
  chunkId: string;
  title: string;
  content: string;
  summary: string | null;
  sourceUrl: string | null;
  channel: string | null;
  score: number;
}

interface RagAnswerResponse {
  answer: string;
  sessionId: string | null;
  agentId: string | null;
  sources: RagSearchHit[];
}

interface AgentOption {
  agentName: string;
  displayName: string | null;
  agentType: string;
  loaded: boolean;
}

interface WidgetMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  sources?: RagSearchHit[];
  error?: boolean;
  retryQuestion?: string;
}

interface PersistedWidgetState {
  version: 1;
  owner: string;
  sessionId: string;
  agentId: string;
  messages: WidgetMessage[];
}

interface SendQuestionOptions {
  appendUserMessage?: boolean;
}

const props = withDefaults(
  defineProps<{
    platformName?: string;
    title?: string;
    agentId?: string;
    apiBase?: string;
  }>(),
  {
    platformName: '统一平台',
    title: '智能客服',
    agentId: '',
    apiBase: '',
  },
);

const STORAGE_PREFIX = 'md.customer-service-widget:v1:';
const MESSAGE_LIMIT = 40;
const WELCOME_PREFIX = '您好，我是平台智能客服。可以帮您查询制度、流程和平台使用问题。';
const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

function browserSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function stateKey(): string {
  return `${STORAGE_PREFIX}${currentUsername() || 'anonymous'}`;
}

function welcomeMessage(): WidgetMessage {
  return {
    id: 'welcome',
    role: 'assistant',
    text: `${WELCOME_PREFIX}\n\n我会基于您有权限访问的内部知识库回答，并显示引用来源。`,
    createdAt: Date.now(),
  };
}

function normalizeMessages(value: unknown): WidgetMessage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item
      && typeof item === 'object'
      && typeof (item as WidgetMessage).id === 'string'
      && typeof (item as WidgetMessage).text === 'string'
      && ((item as WidgetMessage).role === 'user'
        || (item as WidgetMessage).role === 'assistant'))
    .slice(-MESSAGE_LIMIT)
    .map((item) => item as WidgetMessage);
}

function readPersistedState(): PersistedWidgetState | null {
  try {
    const raw = browserSessionStorage()?.getItem(stateKey());
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedWidgetState>;
    const owner = currentUsername() || 'anonymous';
    if (parsed.version !== 1 || parsed.owner !== owner) return null;
    return {
      version: 1,
      owner,
      sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : '',
      agentId: typeof parsed.agentId === 'string' ? parsed.agentId : '',
      messages: normalizeMessages(parsed.messages),
    };
  } catch {
    return null;
  }
}

const restored = readPersistedState();
const open = ref(false);
const sending = ref(false);
const draft = ref('');
const messages = ref<WidgetMessage[]>(
  restored?.messages.length ? restored.messages : [welcomeMessage()],
);
const sessionId = ref(restored?.sessionId ?? '');
const agentId = ref(restored?.agentId ?? props.agentId);
const agents = ref<AgentOption[]>([]);
const agentsLoaded = ref(false);
const scroller = ref<HTMLElement | null>(null);
const input = ref<HTMLTextAreaElement | null>(null);
const launcher = ref<HTMLButtonElement | null>(null);
let requestController: AbortController | null = null;
let requestSeq = 0;
let messageSeq = 0;
let stickToBottom = true;

const apiBase = computed(
  () =>
    (props.apiBase
      || String(import.meta.env.VITE_AGENT_API_BASE ?? '')
      || '/agent-platform').replace(/\/+$/, ''),
);

const canSend = computed(() => Boolean(draft.value.trim()) && !sending.value);
const showSuggestions = computed(
  () => messages.value.length <= 1 && !sending.value,
);
const suggestions = [
  '如何申请平台权限？',
  '报销流程是什么？',
  '帮我查一下相关制度规范',
];

async function readFailure(response: Response): Promise<string> {
  try {
    const body = await response.json() as {
      error?: unknown;
      message?: unknown;
      code?: unknown;
    };
    if (
      body.code === 'RESOURCE_ACCESS_DENIED'
      || body.code === 'PLATFORM_PERMISSION_DENIED'
      || (typeof body.error === 'string' && body.error.includes('没有资源访问权限'))
    ) {
      return '当前账号没有访问该知识库或智能体的权限，请联系管理员开通后再试。';
    }
    if (typeof body.error === 'string' && body.error) return body.error;
    if (typeof body.message === 'string' && body.message) return body.message;
  } catch {
    // Fall through to the status-specific copy.
  }
  if (response.status === 401) return '登录状态已失效，请重新登录后再提问。';
  if (response.status === 403) return '当前账号没有使用知识库智能客服的权限。';
  return `请求失败（${response.status}）`;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await authorizedFetch(`${apiBase.value}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) throw new Error(await readFailure(response));
  return await response.json() as T;
}

function preferredAgent(rows: AgentOption[]): string {
  const loaded = rows.filter((row) => row.loaded !== false);
  const exact = loaded.find((row) => row.agentName === agentId.value);
  if (exact) return exact.agentName;
  const semantic = loaded.find((row) =>
    /(rag|customer|service|knowledge|doc|support)/i.test(
      `${row.agentName} ${row.displayName ?? ''}`,
    ));
  return semantic?.agentName || loaded[0]?.agentName || '';
}

async function resolveAgent(): Promise<string> {
  const configured = props.agentId.trim()
    || String(import.meta.env.VITE_RAG_ASSISTANT_AGENT_ID ?? '').trim();
  if (configured) {
    agentId.value = configured;
    return configured;
  }
  if (!agentsLoaded.value) {
    try {
      agents.value = await requestJson<AgentOption[]>('/api/agents/options');
      agentsLoaded.value = true;
    } catch (error) {
      if (!agentId.value) throw error;
    }
  }
  const selected = preferredAgent(agents.value) || agentId.value;
  if (!selected) {
    throw new Error('智能客服尚未配置可用智能体，请联系管理员。');
  }
  agentId.value = selected;
  return selected;
}

function nextMessageId(role: string): string {
  messageSeq += 1;
  return `${role}-${Date.now()}-${messageSeq}`;
}

function addAssistant(
  text: string,
  options: Pick<WidgetMessage, 'sources' | 'error' | 'retryQuestion'> = {},
): void {
  messages.value.push({
    id: nextMessageId('assistant'),
    role: 'assistant',
    text,
    createdAt: Date.now(),
    ...options,
  });
}

function scrollToBottom(force = false): void {
  void nextTick(() => {
    const element = scroller.value;
    if (!element) return;
    if (force || stickToBottom) element.scrollTop = element.scrollHeight;
  });
}

function onScroll(): void {
  const element = scroller.value;
  if (!element) return;
  stickToBottom =
    element.scrollHeight - element.scrollTop - element.clientHeight <= 72;
}

async function sendQuestion(
  questionText: string,
  options: SendQuestionOptions = {},
): Promise<void> {
  if (sending.value) return;
  const question = questionText.trim();
  if (!question) return;
  draft.value = '';
  if (options.appendUserMessage !== false) {
    messages.value.push({
      id: nextMessageId('user'),
      role: 'user',
      text: question,
      createdAt: Date.now(),
    });
  }
  sending.value = true;
  stickToBottom = true;
  scrollToBottom(true);

  const controller = new AbortController();
  requestSeq += 1;
  const sequence = requestSeq;
  requestController = controller;
  try {
    const targetAgent = await resolveAgent();
    if (sequence !== requestSeq) return;
    const response = await requestJson<RagAnswerResponse>('/api/rag/answer', {
      method: 'POST',
      signal: controller.signal,
      body: JSON.stringify({
        query: question,
        mode: 'AGENT',
        agentId: targetAgent,
        sessionId: sessionId.value || undefined,
        limit: 6,
      }),
    });
    if (sequence !== requestSeq) return;
    sessionId.value = response.sessionId ?? sessionId.value;
    agentId.value = response.agentId ?? targetAgent;
    addAssistant(response.answer, { sources: response.sources ?? [] });
  } catch (error) {
    if (sequence !== requestSeq) return;
    if (error instanceof DOMException && error.name === 'AbortError') {
      addAssistant('已停止本次回答。', { retryQuestion: question });
    } else {
      const text = error instanceof Error ? error.message : String(error);
      addAssistant(text, { error: true, retryQuestion: question });
    }
  } finally {
    if (sequence === requestSeq) {
      if (requestController === controller) requestController = null;
      sending.value = false;
      scrollToBottom();
    }
  }
}

async function submit(): Promise<void> {
  if (!canSend.value) return;
  await sendQuestion(draft.value);
}

async function useSuggestion(text: string): Promise<void> {
  await sendQuestion(text);
}

async function retry(question: string, messageId: string): Promise<void> {
  messages.value = messages.value.filter((message) => message.id !== messageId);
  await sendQuestion(question, { appendUserMessage: false });
}

function stop(): void {
  requestController?.abort();
}

function newConversation(): void {
  requestSeq += 1;
  requestController?.abort();
  requestController = null;
  sessionId.value = '';
  messages.value = [welcomeMessage()];
  draft.value = '';
  sending.value = false;
  stickToBottom = true;
  scrollToBottom(true);
  input.value?.focus();
}

function onComposerKeydown(event: KeyboardEvent): void {
  if (event.isComposing || event.key !== 'Enter' || event.shiftKey) return;
  event.preventDefault();
  void submit();
}

function openWidget(): void {
  open.value = true;
  void nextTick(() => {
    input.value?.focus();
    scrollToBottom(true);
  });
}

function closeWidget(): void {
  open.value = false;
  void nextTick(() => launcher.value?.focus());
}

function onDocumentKeydown(event: KeyboardEvent): void {
  if (open.value && event.key === 'Escape') {
    event.preventDefault();
    closeWidget();
  }
}

function renderMarkdown(text: string): string {
  return markdown.render(text);
}

function sourceTitle(source: RagSearchHit): string {
  return source.title || '未命名文档';
}

function openSource(source: RagSearchHit): void {
  if (!source.sourceUrl || !/^https?:\/\//i.test(source.sourceUrl)) return;
  window.open(source.sourceUrl, '_blank', 'noopener,noreferrer');
}

watch(
  [messages, sessionId, agentId],
  () => {
    try {
      const owner = currentUsername() || 'anonymous';
      const state: PersistedWidgetState = {
        version: 1,
        owner,
        sessionId: sessionId.value,
        agentId: agentId.value,
        messages: messages.value.slice(-MESSAGE_LIMIT),
      };
      browserSessionStorage()?.setItem(`${STORAGE_PREFIX}${owner}`, JSON.stringify(state));
    } catch {
      // Storage quota or privacy mode must not block the conversation.
    }
  },
  { deep: true, immediate: true },
);

onMounted(() => window.addEventListener('keydown', onDocumentKeydown));
onBeforeUnmount(() => {
  requestSeq += 1;
  requestController?.abort();
  window.removeEventListener('keydown', onDocumentKeydown);
  // Logout clears md.token before the authenticated layout unmounts the widget.
  if (!hasSession()) clearCustomerServiceHistory();
});
</script>

<template>
  <Teleport to="body">
    <div class="cs-widget">
      <Transition name="cs-panel">
        <aside
          v-if="open"
          id="md-customer-service-panel"
          class="cs-panel"
          role="dialog"
          aria-modal="false"
          :aria-labelledby="'md-customer-service-title'"
        >
          <header class="cs-head">
            <div class="cs-brand">
              <span class="cs-avatar" aria-hidden="true">
                <svg viewBox="0 0 32 32" fill="none">
                  <path d="M16 4v4" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
                  <circle cx="16" cy="3.5" r="1.5" fill="currentColor" />
                  <rect x="5" y="9" width="22" height="17" rx="6" stroke="currentColor" stroke-width="2" />
                  <circle cx="12" cy="17" r="1.8" fill="currentColor" />
                  <circle cx="20" cy="17" r="1.8" fill="currentColor" />
                  <path d="M12 21.5c2.4 1.4 5.6 1.4 8 0" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                </svg>
              </span>
              <div>
                <h2 id="md-customer-service-title">{{ props.title }}</h2>
                <p>{{ props.platformName }} · 知识库智能服务</p>
              </div>
            </div>
            <div class="cs-head__actions">
              <button type="button" aria-label="开始新对话" title="新对话" @click="newConversation">
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="M10 4v12M4 10h12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                </svg>
              </button>
              <button type="button" aria-label="关闭智能客服" title="关闭" @click="closeWidget">
                <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                  <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
                </svg>
              </button>
            </div>
          </header>

          <div
            ref="scroller"
            class="cs-conversation"
            role="log"
            aria-live="polite"
            aria-relevant="additions text"
            @scroll.passive="onScroll"
          >
            <article
              v-for="message in messages"
              :key="message.id"
              class="cs-message"
              :class="message.role"
            >
              <span v-if="message.role === 'assistant'" class="cs-message__avatar" aria-hidden="true">
                AI
              </span>
              <div class="cs-message__body">
                <div
                  v-if="message.role === 'assistant'"
                  class="cs-markdown"
                  :class="{ 'cs-markdown--error': message.error }"
                  v-html="renderMarkdown(message.text)"
                />
                <p v-else>{{ message.text }}</p>

                <details
                  v-if="message.sources?.length"
                  class="cs-sources"
                >
                  <summary>查看 {{ message.sources.length }} 条引用</summary>
                  <div class="cs-sources__list">
                    <button
                      v-for="(source, index) in message.sources"
                      :key="source.chunkId"
                      type="button"
                      :disabled="!source.sourceUrl || !/^https?:/i.test(source.sourceUrl)"
                      @click="openSource(source)"
                    >
                      <span>[{{ index + 1 }}]</span>
                      <b :title="sourceTitle(source)">{{ sourceTitle(source) }}</b>
                      <small>知识库</small>
                    </button>
                  </div>
                </details>

                <button
                  v-if="message.retryQuestion"
                  class="cs-retry"
                  type="button"
                  @click="retry(message.retryQuestion, message.id)"
                >
                  重新尝试
                </button>
              </div>
            </article>

            <article v-if="sending" class="cs-message assistant">
              <span class="cs-message__avatar" aria-hidden="true">AI</span>
              <div class="cs-typing" role="status" aria-label="智能客服正在查找资料并回答">
                <i /><i /><i />
              </div>
            </article>
          </div>

          <div v-if="showSuggestions" class="cs-suggestions">
            <button
              v-for="suggestion in suggestions"
              :key="suggestion"
              type="button"
              @click="useSuggestion(suggestion)"
            >
              {{ suggestion }}
            </button>
          </div>

          <form class="cs-composer" @submit.prevent="submit">
            <label class="cs-sr-only" for="md-customer-service-input">向智能客服提问</label>
            <textarea
              id="md-customer-service-input"
              ref="input"
              v-model="draft"
              rows="1"
              maxlength="2000"
              placeholder="输入问题，Enter 发送，Shift+Enter 换行"
              :disabled="sending"
              @keydown="onComposerKeydown"
            />
            <button
              v-if="sending"
              class="cs-send cs-stop"
              type="button"
              aria-label="停止回答"
              title="停止"
              @click="stop"
            >
              <span aria-hidden="true" />
            </button>
            <button
              v-else
              class="cs-send"
              type="submit"
              aria-label="发送问题"
              title="发送"
              :disabled="!canSend"
            >
              <svg viewBox="0 0 20 20" fill="none" aria-hidden="true">
                <path d="m3 10 14-7-4.2 14-3.1-5.2L3 10Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" />
                <path d="m9.7 11.8 3.1-3.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" />
              </svg>
            </button>
          </form>
          <p class="cs-footnote">回答来自内部知识库，请以引用原文为准</p>
        </aside>
      </Transition>

      <Transition name="cs-launcher">
        <button
          v-if="!open"
          ref="launcher"
          class="cs-launcher"
          type="button"
          aria-label="打开智能客服"
          aria-controls="md-customer-service-panel"
          :aria-expanded="open"
          @click="openWidget"
        >
          <svg viewBox="0 0 36 36" fill="none" aria-hidden="true">
            <path d="M18 5v4" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            <circle cx="18" cy="4.5" r="1.8" fill="currentColor" />
            <rect x="5" y="10" width="26" height="19" rx="7" stroke="currentColor" stroke-width="2" />
            <circle cx="13" cy="19" r="2" fill="currentColor" />
            <circle cx="23" cy="19" r="2" fill="currentColor" />
            <path d="M13 24c3 1.7 7 1.7 10 0" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
          </svg>
          <span class="cs-launcher__label">智能客服</span>
        </button>
      </Transition>
    </div>
  </Teleport>
</template>

<style scoped>
.cs-widget {
  --cs-pri: var(--pri, #5252ff);
  --cs-pri-hover: var(--pri-hover, #4545e6);
  --cs-pri-soft: var(--pri-soft, #eeeefe);
  --cs-pri-line: var(--pri-line, #d3d3fa);
  --cs-pri-ink: var(--pri-ink, #3d3dc4);
  --cs-panel: var(--panel, #fff);
  --cs-soft: var(--panel-soft, #f6f6fc);
  --cs-tint: var(--panel-tint, #ebebf5);
  --cs-bd: var(--bd, #e5e8ef);
  --cs-bd-soft: var(--bd-soft, #eef0f6);
  --cs-t1: var(--t1, #0b0b0f);
  --cs-t2: var(--t2, #3f3f51);
  --cs-t3: var(--t3, #686880);
  --cs-red: var(--red, #c0342b);
  --cs-font: var(--sans, -apple-system, BlinkMacSystemFont, "Segoe UI",
    "PingFang SC", "Microsoft YaHei", sans-serif);
  --cs-mono: var(--mono, ui-monospace, SFMono-Regular, Consolas, monospace);
  position: fixed;
  right: max(22px, env(safe-area-inset-right));
  bottom: max(22px, env(safe-area-inset-bottom));
  z-index: 2200;
  font-family: var(--cs-font);
  color: var(--cs-t1);
}

.cs-launcher {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 58px;
  height: 58px;
  padding: 0;
  border: 1px solid color-mix(in srgb, var(--cs-pri) 80%, white);
  border-radius: 50%;
  background: var(--cs-pri);
  color: #fff;
  box-shadow: 0 12px 32px -10px color-mix(in srgb, var(--cs-pri) 55%, transparent),
    0 3px 10px rgba(11, 11, 15, 0.16);
  cursor: pointer;
  touch-action: manipulation;
  transition:
    transform 0.18s var(--ease, cubic-bezier(0.32, 0.72, 0, 1)),
    background-color 0.18s ease;
}
.cs-launcher:hover {
  background: var(--cs-pri-hover);
  transform: translateY(-2px);
}
.cs-launcher:active {
  transform: scale(0.96);
}
.cs-launcher:focus-visible,
.cs-panel button:focus-visible,
.cs-panel textarea:focus-visible,
.cs-panel summary:focus-visible {
  outline: 2px solid var(--cs-pri);
  outline-offset: 2px;
}
.cs-launcher svg {
  width: 33px;
  height: 33px;
}
.cs-launcher__label {
  position: absolute;
  right: calc(100% + 10px);
  padding: 6px 9px;
  border: 1px solid var(--cs-bd);
  border-radius: 6px;
  background: var(--cs-panel);
  color: var(--cs-t2);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  opacity: 0;
  transform: translateX(4px);
  pointer-events: none;
  transition: opacity 0.16s ease, transform 0.16s ease;
}
.cs-launcher:hover .cs-launcher__label,
.cs-launcher:focus-visible .cs-launcher__label {
  opacity: 1;
  transform: translateX(0);
}

.cs-panel {
  display: flex;
  flex-direction: column;
  width: min(390px, calc(100vw - 32px));
  height: min(640px, calc(100dvh - 44px));
  min-height: min(420px, calc(100dvh - 44px));
  overflow: hidden;
  border: 1px solid var(--cs-bd);
  border-radius: 16px;
  background: var(--cs-panel);
  box-shadow: 0 24px 60px -20px rgba(11, 11, 15, 0.3),
    0 8px 20px -8px rgba(11, 11, 15, 0.14);
}
.cs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex: 0 0 auto;
  gap: 12px;
  min-height: 66px;
  padding: 10px 12px 10px 14px;
  border-bottom: 1px solid var(--cs-bd-soft);
  background: var(--cs-panel);
}
.cs-brand {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.cs-avatar {
  display: grid;
  flex: 0 0 auto;
  place-items: center;
  width: 38px;
  height: 38px;
  border: 1px solid var(--cs-pri-line);
  border-radius: 11px;
  background: var(--cs-pri-soft);
  color: var(--cs-pri-ink);
}
.cs-avatar svg {
  width: 26px;
  height: 26px;
}
.cs-brand div {
  min-width: 0;
}
.cs-brand h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  line-height: 1.3;
}
.cs-brand p {
  margin: 3px 0 0;
  overflow: hidden;
  color: var(--cs-t3);
  font-size: 11.5px;
  line-height: 1.4;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cs-head__actions {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
}
.cs-head__actions button {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--cs-t3);
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
}
.cs-head__actions button:hover {
  background: var(--cs-tint);
  color: var(--cs-t1);
}
.cs-head__actions svg {
  width: 18px;
  height: 18px;
}

.cs-conversation {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 16px 14px 10px;
  background: var(--cs-soft);
}
.cs-message {
  display: flex;
  gap: 8px;
  margin-bottom: 14px;
}
.cs-message.user {
  justify-content: flex-end;
}
.cs-message__avatar {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  background: var(--cs-pri-soft);
  color: var(--cs-pri-ink);
  font: 700 10px var(--cs-mono);
}
.cs-message__body {
  min-width: 0;
  max-width: calc(100% - 34px);
}
.cs-message.assistant .cs-message__body {
  padding: 9px 11px;
  border: 1px solid var(--cs-bd);
  border-radius: 4px 12px 12px 12px;
  background: var(--cs-panel);
}
.cs-message.user .cs-message__body {
  padding: 9px 12px;
  border-radius: 12px 4px 12px 12px;
  background: var(--cs-pri);
  color: #fff;
}
.cs-message.user p {
  margin: 0;
  font-size: 14px;
  line-height: 1.7;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.cs-markdown {
  color: var(--cs-t2);
  font-size: 14px;
  line-height: 1.72;
  overflow-wrap: anywhere;
}
.cs-markdown--error {
  color: var(--cs-red);
}
.cs-markdown :deep(p) {
  margin: 0 0 8px;
}
.cs-markdown :deep(p:last-child) {
  margin-bottom: 0;
}
.cs-markdown :deep(h1),
.cs-markdown :deep(h2),
.cs-markdown :deep(h3) {
  margin: 10px 0 6px;
  color: var(--cs-t1);
  font-size: 14px;
  line-height: 1.5;
}
.cs-markdown :deep(ul),
.cs-markdown :deep(ol) {
  margin: 6px 0;
  padding-left: 20px;
}
.cs-markdown :deep(code) {
  padding: 1px 4px;
  border-radius: 4px;
  background: var(--cs-tint);
  font-family: var(--cs-mono);
  font-size: 12px;
}
.cs-markdown :deep(pre) {
  max-width: 100%;
  overflow-x: auto;
  padding: 10px;
  border-radius: 8px;
  background: var(--panel-sunken, #eeeef7);
}
.cs-markdown :deep(a) {
  color: var(--cs-pri-ink);
  text-decoration: underline;
}
.cs-markdown :deep(table) {
  display: block;
  width: 100%;
  max-width: 100%;
  margin: 10px 0;
  overflow-x: auto;
  border-collapse: collapse;
  font-size: 13px;
  line-height: 1.55;
}
.cs-markdown :deep(th),
.cs-markdown :deep(td) {
  min-width: 120px;
  padding: 7px 9px;
  border: 1px solid var(--cs-bd-soft);
  text-align: left;
  vertical-align: top;
}
.cs-markdown :deep(th) {
  background: var(--cs-soft);
  color: var(--cs-t1);
  font-weight: 600;
  white-space: nowrap;
}
.cs-sources {
  margin-top: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--cs-bd-soft);
}
.cs-sources summary {
  display: flex;
  align-items: center;
  min-height: 44px;
  margin: -8px 0 0;
  padding: 0 2px;
  color: var(--cs-pri-ink);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
}
.cs-sources__list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin-top: 7px;
}
.cs-sources__list button {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  width: 100%;
  min-height: 44px;
  padding: 6px 7px;
  border: 1px solid var(--cs-bd-soft);
  border-radius: 7px;
  background: var(--cs-soft);
  color: var(--cs-t2);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.cs-sources__list button:disabled {
  cursor: default;
  opacity: 0.78;
}
.cs-sources__list button span {
  color: var(--cs-pri-ink);
  font: 600 12px var(--cs-mono);
}
.cs-sources__list button b {
  display: -webkit-box;
  min-width: 0;
  overflow: hidden;
  font-size: 12px;
  font-weight: 550;
  line-height: 1.4;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}
.cs-sources__list button small {
  color: var(--cs-t3);
  font-size: 12px;
}
.cs-retry {
  min-height: 44px;
  margin-top: 7px;
  padding: 0 12px;
  border: 1px solid var(--cs-bd);
  border-radius: 6px;
  background: var(--cs-panel);
  color: var(--cs-pri-ink);
  font: 600 12px var(--cs-font);
  cursor: pointer;
}
.cs-typing {
  display: flex;
  align-items: center;
  gap: 4px;
  min-height: 34px;
  padding: 8px 12px;
  border: 1px solid var(--cs-bd);
  border-radius: 4px 12px 12px 12px;
  background: var(--cs-panel);
}
.cs-typing i {
  width: 5px;
  height: 5px;
  border-radius: 50%;
  background: var(--cs-t3);
  animation: cs-bounce 1.1s ease-in-out infinite;
}
.cs-typing i:nth-child(2) {
  animation-delay: 0.12s;
}
.cs-typing i:nth-child(3) {
  animation-delay: 0.24s;
}
.cs-suggestions {
  display: flex;
  flex: 0 0 auto;
  gap: 6px;
  flex-wrap: wrap;
  padding: 0 14px 10px;
  background: var(--cs-soft);
}
.cs-suggestions button {
  min-height: 44px;
  padding: 6px 11px;
  border: 1px solid var(--cs-bd);
  border-radius: 999px;
  background: var(--cs-panel);
  color: var(--cs-t2);
  font: 12px var(--cs-font);
  cursor: pointer;
}
.cs-suggestions button:hover {
  border-color: var(--cs-pri-line);
  color: var(--cs-pri-ink);
}
.cs-composer {
  display: flex;
  align-items: flex-end;
  flex: 0 0 auto;
  gap: 7px;
  padding: 10px 12px 6px;
  border-top: 1px solid var(--cs-bd-soft);
  background: var(--cs-panel);
}
.cs-composer textarea {
  flex: 1;
  min-width: 0;
  min-height: 42px;
  max-height: 112px;
  resize: none;
  padding: 10px 11px;
  border: 1px solid var(--cs-bd);
  border-radius: 10px;
  background: var(--cs-soft);
  color: var(--cs-t1);
  font: 14px/1.55 var(--cs-font);
  outline: none;
}
.cs-composer textarea:focus {
  border-color: var(--cs-pri-line);
  background: var(--cs-panel);
}
.cs-composer textarea:disabled {
  opacity: 0.68;
}
.cs-send {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: var(--cs-pri);
  color: #fff;
  cursor: pointer;
}
.cs-send:hover:not(:disabled) {
  background: var(--cs-pri-hover);
}
.cs-send:disabled {
  opacity: 0.42;
  cursor: default;
}
.cs-send svg {
  width: 20px;
  height: 20px;
}
.cs-stop span {
  width: 13px;
  height: 13px;
  border-radius: 2px;
  background: currentColor;
}
.cs-footnote {
  flex: 0 0 auto;
  margin: 0;
  padding: 0 12px max(8px, env(safe-area-inset-bottom));
  background: var(--cs-panel);
  color: var(--cs-t3);
  font-size: 12px;
  line-height: 1.5;
  text-align: center;
}
.cs-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}

.cs-panel-enter-active,
.cs-panel-leave-active {
  transition: opacity 0.18s ease, transform 0.22s var(--ease, cubic-bezier(0.32, 0.72, 0, 1));
  transform-origin: right bottom;
}
.cs-panel-enter-from,
.cs-panel-leave-to {
  opacity: 0;
  transform: translateY(10px) scale(0.97);
}
.cs-launcher-enter-active,
.cs-launcher-leave-active {
  transition: opacity 0.16s ease, transform 0.2s var(--ease, cubic-bezier(0.32, 0.72, 0, 1));
}
.cs-launcher-enter-from,
.cs-launcher-leave-to {
  opacity: 0;
  transform: scale(0.82);
}

@keyframes cs-bounce {
  0%,
  70%,
  100% {
    opacity: 0.35;
    transform: translateY(0);
  }
  35% {
    opacity: 1;
    transform: translateY(-3px);
  }
}

@media (max-width: 640px) {
  .cs-widget {
    right: max(12px, env(safe-area-inset-right));
    bottom: max(12px, env(safe-area-inset-bottom));
  }
  .cs-panel {
    width: calc(100vw - 24px);
    height: min(78dvh, 680px);
    min-height: min(430px, calc(100dvh - 24px));
  }
  .cs-launcher {
    width: 56px;
    height: 56px;
  }
  .cs-launcher__label {
    display: none;
  }
  .cs-composer textarea {
    min-height: 44px;
    font-size: 16px;
  }
}

@media (max-height: 520px) {
  .cs-widget {
    right: max(8px, env(safe-area-inset-right));
    bottom: max(8px, env(safe-area-inset-bottom));
  }
  .cs-panel {
    width: min(390px, calc(100vw - 16px));
    height: calc(100dvh - 16px);
    min-height: 0;
    border-radius: 10px;
  }
  .cs-head {
    min-height: 54px;
    padding-block: 7px;
  }
  .cs-composer textarea {
    min-height: 44px;
    font-size: 16px;
  }
  .cs-conversation {
    padding-block: 10px 7px;
  }
  .cs-footnote {
    display: none;
  }
}

@media (prefers-reduced-motion: reduce) {
  .cs-panel-enter-active,
  .cs-panel-leave-active,
  .cs-launcher-enter-active,
  .cs-launcher-leave-active,
  .cs-launcher,
  .cs-typing i {
    animation: none;
    transition: none;
  }
}
</style>
