<script setup lang="ts">
/*
 * 全局工具确认收件箱。
 *
 * 挂在 AppShell 最外层，轮询当前用户的待确认工单。对话页已经用 SSE 弹窗接管的工单
 * 会被 ChatPage claim 住，这里不重复弹；离开对话页或确认发生在异步子 Agent 上时，
 * 这里会在任意页面把同一张工单强制弹出来，避免必须回到对话页才能处理。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import { platformGovernanceApi, type ToolApproval } from '@/api/platformGovernance';
import { formatDateTime } from '@/lib/format';
import { isToolApprover, readCurrentUsername } from '@/lib/auth';
import { userFacingErrorMessage } from '@/lib/userFacingError';
import { isConfirmationClaimed } from '@/features/chat/confirmationClaims';
import { publishToolApprovalResolved } from '@/features/chat/approvalSync';

type Choice = 'allow' | 'allow_tool' | 'deny';

const POLL_MS = 1500;
const DISMISSED_KEY = 'agent-control-plane:dismissed-admin-confirmations';

const pending = ref<ToolApproval[]>([]);
const choices = ref<Record<string, Choice | undefined>>({});
const submitting = ref(false);
const dismissedIds = ref<Set<string>>(readDismissed());
let timer = 0;
let inFlight = false;

const current = computed(() => pending.value.find((item) =>
  item.status === 'PENDING'
  && !isConfirmationClaimed(item.confirmationId)
  && !dismissedIds.value.has(item.confirmationId),
) ?? null);

const needsAdmin = computed(() => current.value?.approvalMode === 'ADMIN');
const canDecide = computed(() => !needsAdmin.value || isToolApprover());
const allDecided = computed(() =>
  Boolean(current.value)
  && current.value!.tools.every((tool) =>
    typeof choices.value[tool.toolCallId] === 'string'),
);
const dialogVisible = computed(() => Boolean(current.value));

watch(
  () => current.value?.confirmationId,
  () => {
    choices.value = {};
  },
);

function readDismissed(): Set<string> {
  try {
    const raw = sessionStorage.getItem(DISMISSED_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((item) => typeof item === 'string') : []);
  } catch {
    return new Set();
  }
}

function persistDismissed(): void {
  try {
    sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...dismissedIds.value]));
  } catch {
    // 存储不可用时仅本次页面会话生效
  }
}

async function poll(): Promise<void> {
  if (inFlight) return;
  if (!readCurrentUsername()) return;
  inFlight = true;
  try {
    const list = await platformGovernanceApi.listPendingConfirmations();
    pending.value = Array.isArray(list) ? list.filter((item) => item.status === 'PENDING') : [];
  } catch {
    // 登录切换或网络抖动期间静默重试，下一轮会自动恢复
  } finally {
    inFlight = false;
  }
}

function decideAll(choice: Choice): void {
  const item = current.value;
  if (!item) return;
  choices.value = Object.fromEntries(
    item.tools.map((tool) => [tool.toolCallId, choice]),
  );
}

function dismissAdminWaiting(): void {
  const item = current.value;
  if (!item) return;
  dismissedIds.value = new Set([...dismissedIds.value, item.confirmationId]);
  persistDismissed();
}

async function submit(): Promise<void> {
  const item = current.value;
  if (!item || !canDecide.value || !allDecided.value || submitting.value) return;
  const decisions = item.tools.map((tool) => ({
    toolCallId: tool.toolCallId,
    approved: choices.value[tool.toolCallId] !== 'deny',
    applyToolRule: choices.value[tool.toolCallId] === 'allow_tool',
  }));
  submitting.value = true;
  try {
    const result = item.approvalMode === 'ADMIN'
      ? await platformGovernanceApi.decideToolApproval(item.confirmationId, decisions)
      : await platformGovernanceApi.decideSelfConfirmation(item.confirmationId, decisions);
    publishToolApprovalResolved({
      confirmationId: item.confirmationId,
      agentId: item.agentId,
      userId: item.userId,
      sessionId: item.sessionId,
      runId: '',
      status: result.resumeStatus || 'SCHEDULED',
      output: '',
    });
    ElMessage.success(result.message || '确认已提交，Agent 将在后台继续执行');
    pending.value = pending.value.filter((row) => row.confirmationId !== item.confirmationId);
    choices.value = {};
    await poll();
  } catch (error) {
    ElMessage.error(userFacingErrorMessage(error));
  } finally {
    submitting.value = false;
  }
}

onMounted(() => {
  void poll();
  timer = window.setInterval(() => void poll(), POLL_MS);
  window.addEventListener('md-console:refresh', poll);
});

onBeforeUnmount(() => {
  window.clearInterval(timer);
  window.removeEventListener('md-console:refresh', poll);
});
</script>

<template>
  <el-dialog
    :model-value="dialogVisible"
    title="工具调用需要确认"
    width="min(760px, calc(100vw - 32px))"
    :show-close="false"
    :close-on-click-modal="false"
    :close-on-press-escape="false"
    align-center
    append-to-body
  >
    <template v-if="current">
      <p class="gcf-intro">
        <template v-if="canDecide">
          Agent 请求执行以下工具，请确认是否允许。参数由服务端保存，页面无法篡改。
        </template>
        <template v-else>
          子 Agent 的以下工具调用需要管理员审批，当前账号无权直接处理。
        </template>
      </p>
      <div class="gcf-meta">
        <span class="mono">{{ current.confirmationId }}</span>
        <span>发起 Agent：{{ current.agentId }}</span>
        <span v-if="current.targetAgentName">执行子 Agent：{{ current.targetAgentName }}</span>
        <span>有效期至 {{ formatDateTime(current.expiresAtMs) }}</span>
      </div>
      <div class="gcf-tools">
        <section
          v-for="tool in current.tools"
          :key="tool.toolCallId"
          class="gcf-tool"
        >
          <header class="gcf-tool__hd">
            <div>
              <b class="mono">{{ tool.name }}</b>
              <span class="hint mono">{{ tool.toolCallId }}</span>
            </div>
            <div v-if="canDecide" class="gcf-choice" role="group" :aria-label="`${tool.name} 的执行决定`">
              <button
                type="button"
                :class="{ on: choices[tool.toolCallId] === 'allow' }"
                :aria-pressed="choices[tool.toolCallId] === 'allow'"
                @click="choices[tool.toolCallId] = 'allow'"
              >仅本次</button>
              <button
                type="button"
                :class="{ on: choices[tool.toolCallId] === 'allow_tool' }"
                :aria-pressed="choices[tool.toolCallId] === 'allow_tool'"
                @click="choices[tool.toolCallId] = 'allow_tool'"
              >始终允许</button>
              <button
                type="button"
                class="danger"
                :class="{ on: choices[tool.toolCallId] === 'deny' }"
                :aria-pressed="choices[tool.toolCallId] === 'deny'"
                @click="choices[tool.toolCallId] = 'deny'"
              >拒绝</button>
            </div>
          </header>
          <pre class="gcf-input">{{ JSON.stringify(tool.input, null, 2) }}</pre>
        </section>
      </div>
      <div v-if="canDecide" class="gcf-bulk">
        <el-button @click="decideAll('deny')">全部拒绝</el-button>
        <el-button @click="decideAll('allow')">全部允许本次</el-button>
      </div>
      <p v-if="canDecide && !allDecided" class="gcf-hint" role="status">
        每个工具都需要选择后才能继续。
      </p>
    </template>
    <template #footer>
      <template v-if="!canDecide">
        <el-button @click="dismissAdminWaiting">知道了，等待管理员</el-button>
      </template>
      <template v-else>
        <el-button :disabled="submitting" @click="decideAll('deny'); submit()">
          拒绝并继续
        </el-button>
        <el-button
          type="primary"
          :loading="submitting"
          :disabled="!allDecided"
          @click="submit"
        >
          {{ needsAdmin ? '提交审批' : '提交决定' }}
        </el-button>
      </template>
    </template>
  </el-dialog>
</template>

<style scoped>
.gcf-intro {
  margin: 0 0 12px;
  color: var(--t2);
  line-height: 1.7;
}
.gcf-meta {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 16px;
  margin-bottom: 12px;
  color: var(--t3);
  font-size: 12px;
}
.gcf-tools {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: min(52vh, 520px);
  overflow: auto;
}
.gcf-tool {
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  padding: 12px;
  background: var(--bg);
}
.gcf-tool__hd {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 8px;
}
.gcf-tool__hd > div:first-child {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.gcf-choice {
  display: flex;
  flex: 0 0 auto;
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
}
.gcf-choice button {
  border: 0;
  background: var(--panel);
  padding: 5px 9px;
  color: var(--t2);
  cursor: pointer;
  font-size: 12px;
}
.gcf-choice button + button {
  border-left: 1px solid var(--bd);
}
.gcf-choice button.on {
  background: var(--accent-soft, #eef2ff);
  color: var(--accent, #4f46e5);
  font-weight: 600;
}
.gcf-choice button.danger.on {
  background: #fef2f2;
  color: #dc2626;
}
.gcf-input {
  margin: 0;
  padding: 8px 10px;
  max-height: 180px;
  overflow: auto;
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  font-size: 12px;
  line-height: 1.55;
  white-space: pre-wrap;
  word-break: break-word;
}
.gcf-bulk {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.gcf-hint {
  margin: 10px 0 0;
  color: var(--t3);
  font-size: 12px;
}
</style>
