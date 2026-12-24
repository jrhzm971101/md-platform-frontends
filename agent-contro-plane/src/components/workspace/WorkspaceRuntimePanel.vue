<script setup lang="ts">
/**
 * 工作区运行态文件。
 *
 * 这里只读：可见范围由 Nacos 的 runtime-visible-paths 控制。优先读取存活沙箱，
 * claim 不存在时回退 TOS 冷快照；MEMORY.md / memory/ 独立从 PVC 读取。
 */
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import {
  listWorkspaceRuntimeFiles,
  listWorkspaceRuntimeSessions,
  listWorkspaceUsers,
  readWorkspaceRuntimeFile,
} from '@/api/controlplane';
import type { WorkspaceRuntimeEntry } from '@/api/controlplane/types';
import { messageOf } from '@/features/controlplane/feedback';
import { queryKeys } from '@/lib/queryKeys';
import { formatBytes, formatRelative } from '@/lib/format';
import PaneCard from '@/components/ui/PaneCard.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';

const props = defineProps<{ agentName: string }>();
const queryClient = useQueryClient();

const selectedUserId = ref('');
const selectedSessionId = ref('');
const currentDir = ref('');
const openPath = ref<string | null>(null);

const { data: users, isLoading: usersLoading, error: usersError } = useQuery({
  queryKey: computed(() => queryKeys.workspaceUsers(props.agentName)),
  queryFn: () => listWorkspaceUsers(props.agentName),
});

watch(users, (rows) => {
  const available = rows ?? [];
  if (selectedUserId.value && available.some((row) => row.userId === selectedUserId.value)) {
    return;
  }
  selectedUserId.value = available[0]?.userId ?? '';
}, { immediate: true });

const {
  data: sessions,
  isLoading: sessionsLoading,
  error: sessionsError,
} = useQuery({
  queryKey: computed(() =>
    queryKeys.workspaceRuntimeSessions(props.agentName, selectedUserId.value)),
  queryFn: () => listWorkspaceRuntimeSessions(props.agentName, selectedUserId.value),
  enabled: () => Boolean(selectedUserId.value),
});

watch(sessions, (rows) => {
  const available = rows ?? [];
  if (selectedSessionId.value && available.some((row) => row.sessionId === selectedSessionId.value)) {
    return;
  }
  selectedSessionId.value = available[0]?.sessionId ?? '';
}, { immediate: true });

watch([selectedUserId, selectedSessionId], () => {
  currentDir.value = '';
  openPath.value = null;
});

const runtimeReady = computed(() =>
  Boolean(selectedUserId.value && selectedSessionId.value),
);

const {
  data: dir,
  isLoading: dirLoading,
  error: dirError,
} = useQuery({
  queryKey: computed(() => queryKeys.workspaceRuntimeDir(
    props.agentName,
    selectedUserId.value,
    selectedSessionId.value,
    currentDir.value,
  )),
  queryFn: () => listWorkspaceRuntimeFiles(
    props.agentName,
    selectedUserId.value,
    selectedSessionId.value,
    currentDir.value,
  ),
  enabled: runtimeReady,
});

const {
  data: file,
  isLoading: fileLoading,
  error: fileError,
} = useQuery({
  queryKey: computed(() => queryKeys.workspaceRuntimeFile(
    props.agentName,
    selectedUserId.value,
    selectedSessionId.value,
    openPath.value ?? '',
  )),
  queryFn: () => readWorkspaceRuntimeFile(
    props.agentName,
    selectedUserId.value,
    selectedSessionId.value,
    openPath.value ?? '',
  ),
  enabled: () => runtimeReady.value && Boolean(openPath.value),
});

const entries = computed(() => dir.value?.entries ?? []);
const sourceLabel = computed(() => {
  const source = file.value?.source ?? dir.value?.source;
  if (source === 'LIVE_SANDBOX') return '实时沙箱';
  if (source === 'LIVE_MIXED') return '实时沙箱 + 本地记忆';
  if (source === 'TOS_SNAPSHOT') return 'TOS 会话快照';
  if (source === 'MIXED') return 'TOS 快照 + 本地记忆';
  return source === 'LOCAL' ? '本地工作区' : '—';
});

const crumbs = computed(() => {
  const out: Array<{ label: string; path: string }> = [{ label: '运行态', path: '' }];
  let acc = '';
  for (const part of currentDir.value ? currentDir.value.split('/') : []) {
    acc = acc ? `${acc}/${part}` : part;
    out.push({ label: part, path: acc });
  }
  return out;
});

function enterDir(path: string): void {
  currentDir.value = path;
  openPath.value = null;
}

function openEntry(row: WorkspaceRuntimeEntry): void {
  if (row.directory) {
    enterDir(row.path);
    return;
  }
  openPath.value = row.path;
}

function refresh(): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
}

function timeOf(value: number | null | undefined): string {
  return value ? formatRelative(new Date(value).toISOString()) : '—';
}
</script>

<template>
  <PaneCard title="运行态文件" right="只读">
    <AppNote>
      优先展示存活 Sandbox 中的实时文件；沙箱销毁后才从 TOS 冷快照读取。快照在 SandboxClaim
      销毁前保存，不再每轮对话上传。<b>MEMORY.md</b> 与 <b>memory/</b> 独立来自工作区 PVC。
      可浏览目录由 Nacos 配置控制，不提供保存、删除、版本或回滚操作。
    </AppNote>

    <div class="scope">
      <el-select
        v-model="selectedUserId"
        filterable
        :loading="usersLoading"
        placeholder="选择 userId"
        style="width: 270px"
      >
        <el-option
          v-for="row in users ?? []"
          :key="row.userId"
          :label="row.userId"
          :value="row.userId"
        >
          <span class="opt">
            <span class="mono">{{ row.userId }}</span>
            <span class="hint">{{ row.runs }} 次 · {{ timeOf(row.lastActiveMs) }}</span>
          </span>
        </el-option>
      </el-select>

      <el-select
        v-model="selectedSessionId"
        filterable
        :loading="sessionsLoading"
        :disabled="!selectedUserId"
        placeholder="选择会话"
        style="width: 360px"
      >
        <el-option
          v-for="row in sessions ?? []"
          :key="row.sessionId"
          :label="row.sessionId"
          :value="row.sessionId"
        >
          <span class="opt">
            <span class="mono ellipsis">{{ row.sessionId }}</span>
            <span class="hint">{{ row.runs }} 次 · {{ timeOf(row.lastActiveMs) }}</span>
          </span>
        </el-option>
      </el-select>

      <el-button :disabled="!runtimeReady" @click="refresh">刷新</el-button>
      <span class="source">
        <AppBadge variant="managed">{{ sourceLabel }}</AppBadge>
        <span v-if="dir?.snapshotId" class="mono hint" :title="dir.snapshotId">
          {{ dir.snapshotId.slice(0, 12) }}
        </span>
      </span>
    </div>

    <EmptyState
      v-if="usersError"
      title="读不到运行身份"
      :hint="messageOf(usersError)"
    />
    <EmptyState
      v-else-if="!usersLoading && (users ?? []).length === 0"
      title="这个 Agent 还没有运行过的身份"
      hint="先发起一次对话，框架会为该身份和会话生成运行态文件。"
    />
    <EmptyState
      v-else-if="sessionsError"
      title="读不到会话"
      :hint="messageOf(sessionsError)"
    />
    <EmptyState
      v-else-if="selectedUserId && !sessionsLoading && (sessions ?? []).length === 0"
      title="这个身份还没有可查看的会话"
      hint="完成一次 Agent 调用后再回来查看。"
    />
  </PaneCard>

  <section v-if="runtimeReady" class="loc">
    <nav class="crumbs" aria-label="运行态路径">
      <template v-for="(crumb, index) in crumbs" :key="crumb.path">
        <span v-if="index > 0" class="sep">/</span>
        <button type="button" class="crumb" @click="enterDir(crumb.path)">
          {{ crumb.label }}
        </button>
      </template>
    </nav>
    <span class="hint">可浏览目录由 Nacos 控制；隐藏文件和缓存目录不会展示</span>
  </section>

  <TableCard
    v-if="runtimeReady && !openPath"
    :title="currentDir ? `${currentDir}/` : '运行态根目录'"
    :count="entries.length"
    :loading="dirLoading && entries.length === 0"
  >
    <EmptyState
      v-if="dirError"
      title="读不到运行态文件"
      :hint="messageOf(dirError)"
    />
    <EmptyState
      v-else-if="entries.length === 0"
      title="这个会话还没有运行态文件"
      hint="请确认文件位于实时沙箱或已保存的 TOS 冷快照，并检查 Nacos 的运行态可见目录配置。"
    />
    <el-table v-else :data="entries">
      <el-table-column label="名称" min-width="280" show-overflow-tooltip>
        <template #default="{ row }">
          <button type="button" class="name" @click="openEntry(row)">
            {{ row.name }}<span v-if="row.directory">/</span>
          </button>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="90">
        <template #default="{ row }">{{ row.directory ? '目录' : '文件' }}</template>
      </el-table-column>
      <el-table-column label="大小" width="110" align="right">
        <template #default="{ row }">
          <span class="mono">{{ row.directory ? '—' : formatBytes(row.sizeBytes) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="最近修改" width="160">
        <template #default="{ row }">{{ timeOf(row.modifiedAtMs) }}</template>
      </el-table-column>
      <el-table-column label="权限" width="100">
        <template #default><AppBadge variant="wait">只读</AppBadge></template>
      </el-table-column>
      <el-table-column label="操作" width="90" align="right">
        <template #default="{ row }">
          <el-button link size="small" @click="openEntry(row)">
            {{ row.directory ? '进入' : '查看' }}
          </el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>

  <TableCard
    v-else-if="runtimeReady"
    :title="openPath ?? ''"
    :loading="fileLoading"
  >
    <template #actions>
      <AppBadge variant="wait">只读</AppBadge>
      <el-button size="small" @click="openPath = null">返回目录</el-button>
    </template>

    <EmptyState v-if="fileError" title="读不到运行态文件" :hint="messageOf(fileError)" />
    <div v-else-if="file" class="reader">
      <AppNote v-if="file.truncated" tone="warn">
        文件超过后端 512 KiB 的读取上限，当前内容已被截断；这不是完整文件。
      </AppNote>
      <pre>{{ file.content }}</pre>
      <div class="meta">
        <span>{{ formatBytes(file.sizeBytes) }}</span>
        <span>{{ sourceLabel }}</span>
        <span>{{ timeOf(file.modifiedAtMs) }}</span>
        <span v-if="file.snapshotId" class="mono ellipsis" :title="file.snapshotId">
          snapshot {{ file.snapshotId }}
        </span>
      </div>
    </div>
  </TableCard>
</template>

<style scoped>
.scope {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex-wrap: wrap;
  margin-top: var(--s3);
}
.opt {
  display: flex;
  justify-content: space-between;
  gap: var(--s5);
  width: 100%;
}
.source {
  display: inline-flex;
  align-items: center;
  gap: var(--s2);
  margin-left: auto;
}
.loc {
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding: var(--s3) var(--s5);
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.crumbs {
  display: flex;
  align-items: center;
  gap: var(--s1);
  flex: 1;
  flex-wrap: wrap;
}
.crumb {
  padding: 2px 6px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--pri);
  cursor: pointer;
}
.crumb:hover {
  background: var(--pri-soft);
}
.sep {
  color: var(--t3);
}
.name {
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--t1);
  cursor: pointer;
  text-align: left;
}
.name:hover {
  color: var(--pri);
}
.reader > * + * {
  margin-top: var(--s3);
}
.reader pre {
  min-height: 360px;
  max-height: 620px;
  overflow: auto;
  margin: 0;
  padding: var(--s4);
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--bg);
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.75;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.meta {
  display: flex;
  gap: var(--s4);
  flex-wrap: wrap;
  color: var(--t3);
  font-size: 12px;
}
.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
