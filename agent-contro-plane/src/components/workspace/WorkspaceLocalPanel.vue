<script setup lang="ts">
/**
 * 本地工作区直接管理。
 *
 * Sandbox 关闭时，页面操作的是宿主机上的 Harness workspace，不再经过 TOS 配置仓库，
 * 也不存在 MySQL 工作区文件副本。运行态目录仍按后端 writable 标记保持只读。
 */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessageBox } from 'element-plus';
import {
  deleteWorkspaceFile,
  listWorkspaceFiles,
  listWorkspaceUsers,
  readWorkspaceFile,
  saveWorkspaceFile,
} from '@/api/controlplane';
import type { WorkspaceEntry } from '@/api/controlplane/types';
import { messageOf, notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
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
const currentDir = ref('');
const openPath = ref<string | null>(null);
const newFile = ref(false);
const draft = ref('');
const savedDraft = ref('');

const {
  data: users,
  isLoading: usersLoading,
} = useQuery({
  queryKey: computed(() => queryKeys.workspaceUsers(props.agentName)),
  queryFn: () => listWorkspaceUsers(props.agentName),
});

watch(users, (rows) => {
  if (!selectedUserId.value && rows?.length) {
    selectedUserId.value = rows[0].userId;
  }
}, { immediate: true });

const {
  data: dir,
  isLoading: dirLoading,
  error: dirError,
} = useQuery({
  queryKey: computed(() => queryKeys.workspaceDir(
    props.agentName, selectedUserId.value, currentDir.value,
  )),
  queryFn: () => listWorkspaceFiles(
    props.agentName, selectedUserId.value, currentDir.value,
  ),
  enabled: () => !usersLoading.value
    && (Boolean(selectedUserId.value) || (users.value?.length ?? 0) === 0),
});

const {
  data: file,
  isLoading: fileLoading,
  error: fileError,
} = useQuery({
  queryKey: computed(() => queryKeys.workspaceFile(
    props.agentName, selectedUserId.value, openPath.value ?? '',
  )),
  queryFn: () => readWorkspaceFile(
    props.agentName, selectedUserId.value, openPath.value ?? '',
  ),
  enabled: () => Boolean(openPath.value && !newFile.value),
});

watch([selectedUserId, () => props.agentName], () => {
  currentDir.value = '';
  closeEditor();
});

watch(file, (value) => {
  if (!value || newFile.value) return;
  draft.value = value.content;
  savedDraft.value = value.content;
}, { immediate: true });

const entries = computed(() => dir.value?.entries ?? []);
const writableCount = computed(() => entries.value.filter((row) => row.writable).length);
const dirty = computed(() => draft.value !== savedDraft.value);
const draftBytes = computed(() => new TextEncoder().encode(draft.value).length);
const crumbs = computed(() => {
  const out: Array<{ label: string; path: string }> = [{ label: '本机工作区', path: '' }];
  let acc = '';
  for (const part of currentDir.value ? currentDir.value.split('/') : []) {
    acc = acc ? `${acc}/${part}` : part;
    out.push({ label: part, path: acc });
  }
  return out;
});

function closeEditor(): void {
  openPath.value = null;
  newFile.value = false;
  draft.value = '';
  savedDraft.value = '';
}

function enterDir(path: string): void {
  currentDir.value = path;
  closeEditor();
}

function openEntry(row: WorkspaceEntry): void {
  if (row.directory) {
    enterDir(row.path);
    return;
  }
  newFile.value = false;
  openPath.value = row.path;
}

function refresh(): void {
  void queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
}

function timeOf(value: string): string {
  return value ? formatRelative(value) : '—';
}

async function createFile(): Promise<void> {
  try {
    const result = await ElMessageBox.prompt(
      '输入本机工作区内的相对路径，例如 knowledge/faq.md',
      '新建文件',
      {
        inputValue: currentDir.value ? `${currentDir.value}/` : '',
        confirmButtonText: '打开编辑器',
        cancelButtonText: '取消',
        inputValidator: (value: string) => {
          const text = value.trim();
          if (!text) return '路径不能为空';
          if (text.startsWith('/') || text.startsWith('.')) return '请输入不以点或斜杠开头的相对路径';
          if (text.endsWith('/')) return '不能以 / 结尾';
          if (/(^|\/)\.\.?($|\/)/.test(text)) return '不能包含 . 或 ..';
          return true;
        },
      },
    );
    newFile.value = true;
    openPath.value = result.value.trim();
    draft.value = '';
    savedDraft.value = '';
  } catch {
    // 用户取消
  }
}

const saveMutation = useMutation({
  mutationFn: () => saveWorkspaceFile({
    agentName: props.agentName,
    userId: selectedUserId.value,
    path: openPath.value ?? '',
    content: draft.value,
  }),
  onSuccess: async () => {
    savedDraft.value = draft.value;
    newFile.value = false;
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
    notifySuccess('已保存到本机工作区');
  },
  onError: (error) => notifyFailure(error, '保存本机工作区文件失败'),
});

const deleteMutation = useMutation({
  mutationFn: (path: string) => deleteWorkspaceFile(
    props.agentName, selectedUserId.value, path,
  ),
  onSuccess: async (result) => {
    if (openPath.value === result.path || openPath.value?.startsWith(`${result.path}/`)) {
      closeEditor();
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
    notifySuccess(`已删除 ${result.path}`);
  },
  onError: (error) => notifyFailure(error, '删除本机工作区文件失败'),
});

async function confirmDelete(entry: WorkspaceEntry): Promise<void> {
  try {
    await ElMessageBox.confirm(
      entry.directory
        ? `删除空目录「${entry.path}」？非空目录会被后端拒绝。`
        : `删除文件「${entry.path}」？该操作直接修改本机工作区，无法从页面恢复。`,
      '确认删除',
      { type: 'warning', confirmButtonText: '删除', cancelButtonText: '取消' },
    );
  } catch {
    return;
  }
  deleteMutation.mutate(entry.path);
}
</script>

<template>
  <PaneCard title="本机工作区" right="直接读写宿主机">
    <AppNote>
      当前未启用 Sandbox，页面直接读写宿主机上的 Harness workspace。
      文件不再写入 MySQL；<b>MEMORY.md</b>、<b>memory/</b> 等运行态文件仍由框架维护并保持只读。
    </AppNote>

    <div class="scope">
      <el-select
        v-model="selectedUserId"
        clearable
        filterable
        allow-create
        :loading="usersLoading"
        placeholder="默认工作区（不指定 userId）"
        style="width: 340px"
      >
        <el-option label="默认工作区（不带 userId）" value="" />
        <el-option
          v-for="row in users ?? []"
          :key="row.userId"
          :label="row.userId"
          :value="row.userId"
        >
          <span class="opt">
            <span class="mono">{{ row.userId }}</span>
            <span class="hint">{{ row.runs }} 次 · {{ formatRelative(new Date(row.lastActiveMs).toISOString()) }}</span>
          </span>
        </el-option>
      </el-select>
      <el-button :loading="dirLoading" @click="refresh">刷新</el-button>
      <span class="hint">{{ writableCount }} 个可写条目</span>
    </div>
  </PaneCard>

  <section class="loc">
    <nav class="crumbs" aria-label="本机工作区路径">
      <template v-for="(crumb, index) in crumbs" :key="crumb.path">
        <span v-if="index > 0" class="sep">/</span>
        <button type="button" class="crumb" @click="enterDir(crumb.path)">
          {{ crumb.label }}
        </button>
      </template>
    </nav>
    <el-button size="small" @click="createFile">新建文件</el-button>
  </section>

  <TableCard
    v-if="!openPath"
    :title="currentDir ? `${currentDir}/` : '工作区根目录'"
    :count="entries.length"
    :loading="dirLoading && entries.length === 0"
  >
    <EmptyState
      v-if="dirError"
      title="读不到本机工作区"
      :hint="messageOf(dirError)"
    />
    <EmptyState
      v-else-if="entries.length === 0"
      title="这个目录还没有文件"
      hint="可以直接新建文件，或等待 Agent 首次运行生成运行态目录。"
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
          <span class="mono">{{ row.directory || !row.size ? '—' : formatBytes(row.size) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="最近修改" width="160">
        <template #default="{ row }">{{ timeOf(row.modifiedAt) }}</template>
      </el-table-column>
      <el-table-column label="权限" width="100">
        <template #default="{ row }">
          <AppBadge :variant="row.writable ? 'rw' : 'ro'">
            {{ row.writable ? '可写' : '只读' }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="150" align="right">
        <template #default="{ row }">
          <el-button link size="small" @click="openEntry(row)">
            {{ row.directory ? '进入' : (row.writable ? '编辑' : '查看') }}
          </el-button>
          <el-button
            v-if="row.writable"
            link
            type="danger"
            size="small"
            @click="confirmDelete(row)"
          >
            删除
          </el-button>
        </template>
      </el-table-column>
    </el-table>
  </TableCard>

  <TableCard
    v-else
    :title="openPath"
    :loading="fileLoading && !newFile"
  >
    <template #actions>
      <AppBadge v-if="newFile" variant="wait">尚未写入</AppBadge>
      <AppBadge v-else :variant="file?.writable ? 'rw' : 'ro'">
        {{ file?.writable ? '可写' : '只读' }}
      </AppBadge>
      <el-button
        v-if="file?.writable || newFile"
        size="small"
        :loading="saveMutation.isPending.value"
        :disabled="!dirty || saveMutation.isPending.value"
        @click="saveMutation.mutate()"
      >
        保存
      </el-button>
      <el-button
        v-if="file?.writable && !newFile"
        size="small"
        type="danger"
        plain
        :loading="deleteMutation.isPending.value"
        @click="openPath && confirmDelete({
          name: openPath.split('/').pop() ?? openPath,
          path: openPath,
          directory: false,
          size: file?.size ?? 0,
          modifiedAt: '',
          writable: true,
        })"
      >
        删除
      </el-button>
      <el-button size="small" @click="closeEditor">返回目录</el-button>
    </template>

    <EmptyState v-if="fileError" title="读不到本机文件" :hint="messageOf(fileError)" />
    <div v-else class="editor">
      <AppNote v-if="file?.truncated" tone="warn">
        文件超过后端读取上限，当前内容已被截断；请勿直接保存截断内容。
      </AppNote>
      <el-input
        v-model="draft"
        type="textarea"
        :rows="24"
        resize="vertical"
        :readonly="!newFile && !file?.writable"
        class="mono-input"
        placeholder="Markdown / JSON / YAML"
      />
      <div class="meta">
        <span>{{ formatBytes(draftBytes) }}</span>
        <span v-if="dirty" class="dirty">有未保存改动</span>
        <span v-else class="hint">与服务端一致</span>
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
.editor > * + * {
  margin-top: var(--s3);
}
.meta {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex-wrap: wrap;
}
.dirty {
  color: var(--amb);
}
.mono-input :deep(textarea) {
  font-family: var(--mono);
  font-size: 12.5px;
  line-height: 1.7;
}
</style>
