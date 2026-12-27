<script setup lang="ts">
/**
 * 工作区 · TOS 配置详情。
 *
 * 配置文件正文在 TOS，MySQL 保存 revision / 版本 / checksum。页面保存后不直接改
 * 运行中的 Sandbox，而是在下一次 Agent 调用前按 revision 同步，避免旧快照覆盖新配置。
 */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import {
  deleteWorkspaceConfigFile,
  diffWorkspaceConfigVersions,
  listAgents,
  listWorkspaceConfigAgents,
  listWorkspaceConfigFiles,
  listWorkspaceConfigVersions,
  listWorkspaceUsers,
  migrateWorkspaceConfig,
  readWorkspaceConfigFile,
  rollbackWorkspaceConfigFile,
  saveWorkspaceConfigFile,
} from '@/api/controlplane';
import type {
  WorkspaceConfigAgentRow,
  WorkspaceConfigDiffView,
  WorkspaceConfigEntry,
  WorkspaceConfigScope,
  WorkspaceConfigVersionRow,
} from '@/api/controlplane/types';
import { confirmDeleteAction, messageOf, notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { alertAction, promptAction } from '@/features/controlplane/confirmation';
import { queryKeys } from '@/lib/queryKeys';
import { chatLink, harnessLink } from '@/lib/links';
import { formatBytes, formatRelative } from '@/lib/format';
import { agentDisplayName } from '@/lib/agentDisplay';
import PageHeader from '@/components/ui/PageHeader.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import AppNote from '@/components/ui/AppNote.vue';
import MetadataTable from '@/components/ui/MetadataTable.vue';
import WorkspaceLocalPanel from '@/components/workspace/WorkspaceLocalPanel.vue';
import WorkspaceRuntimePanel from '@/components/workspace/WorkspaceRuntimePanel.vue';
import WorkspaceCodeChangesPanel from '@/components/workspace/WorkspaceCodeChangesPanel.vue';
import type { KVItem } from '@/components/ui/types';

const props = defineProps<{ agentName: string }>();
const router = useRouter();
const queryClient = useQueryClient();

const viewMode = ref<'CONFIG' | 'RUNTIME' | 'CHANGES'>('CONFIG');
const scopeType = ref<WorkspaceConfigScope>('AGENT');
const scopeUserId = ref('');
const currentDir = ref('');
const openPath = ref<string | null>(null);
const newFile = ref(false);
const draft = ref('');
const savedDraft = ref('');
const changeNote = ref('');
const fromVersionId = ref('');
const toVersionId = ref('');
const diff = ref<WorkspaceConfigDiffView | null>(null);

const scopeId = computed(() => scopeType.value === 'AGENT' ? props.agentName : scopeUserId.value);
const scopeReady = computed(() =>
  scopeType.value === 'AGENT' || Boolean(scopeUserId.value.trim()),
);

const { data: agents } = useQuery({
  queryKey: queryKeys.workspaceConfigAgents,
  queryFn: listWorkspaceConfigAgents,
});
const { data: agentCatalog } = useQuery({ queryKey: queryKeys.agents, queryFn: listAgents });
const displayNameOf = computed(() => agentDisplayName(agentCatalog.value));
const selectedAgent = computed<WorkspaceConfigAgentRow | null>(
  () => (agents.value ?? []).find((row) => row.agentName === props.agentName) ?? null,
);
const localMode = computed(() => selectedAgent.value?.storageMode === 'LOCAL');
const { data: workspaceUsers } = useQuery({
  queryKey: computed(() => queryKeys.workspaceUsers(props.agentName)),
  queryFn: () => listWorkspaceUsers(props.agentName),
});

const agentKv = computed<KVItem[]>(() => {
  const row = selectedAgent.value;
  return [
    { label: 'Agent', value: displayNameOf.value(props.agentName) },
    { label: '当前版本', value: row ? `r${row.revision}` : 'r0', mono: true },
    { label: '文件数', value: String(row?.files ?? 0) },
  ];
});

const { data: dir, isLoading: dirLoading, error: dirError } = useQuery({
  queryKey: computed(() => queryKeys.workspaceConfigDir(
    props.agentName, scopeType.value, scopeId.value, currentDir.value,
  )),
  queryFn: () => listWorkspaceConfigFiles(
    props.agentName, scopeType.value, scopeId.value, currentDir.value,
  ),
  enabled: scopeReady,
});

const entries = computed(() => dir.value?.entries ?? []);
const crumbs = computed(() => {
  const out: Array<{ label: string; path: string }> = [{ label: '配置', path: '' }];
  let acc = '';
  for (const part of currentDir.value ? currentDir.value.split('/') : []) {
    acc = acc ? `${acc}/${part}` : part;
    out.push({ label: part, path: acc });
  }
  return out;
});

const { data: file, isLoading: fileLoading, error: fileError } = useQuery({
  queryKey: computed(() => queryKeys.workspaceConfigFile(
    props.agentName, scopeType.value, scopeId.value, openPath.value ?? '',
  )),
  queryFn: () => readWorkspaceConfigFile(
    props.agentName, scopeType.value, scopeId.value, openPath.value ?? '',
  ),
  enabled: () => scopeReady.value && Boolean(openPath.value && !newFile.value),
});

const {
  data: versions,
  isLoading: versionsLoading,
} = useQuery({
  queryKey: computed(() => queryKeys.workspaceConfigVersions(
    props.agentName, scopeType.value, scopeId.value, openPath.value ?? '',
  )),
  queryFn: () => listWorkspaceConfigVersions(
    props.agentName, scopeType.value, scopeId.value, openPath.value ?? '',
  ),
  enabled: () => scopeReady.value && Boolean(openPath.value && !newFile.value),
});

watch(file, (value) => {
  if (!value || newFile.value) return;
  draft.value = value.content;
  savedDraft.value = value.content;
}, { immediate: true });

watch(versions, (rows) => {
  const list = rows ?? [];
  fromVersionId.value = list[1]?.versionId ?? '';
  toVersionId.value = list[0]?.versionId ?? '';
  diff.value = null;
}, { immediate: true });

watch([() => props.agentName, scopeType, scopeUserId], () => {
  currentDir.value = '';
  closeEditor();
});

const dirty = computed(() => draft.value !== savedDraft.value);
const draftBytes = computed(() => new TextEncoder().encode(draft.value).length);

function closeEditor(): void {
  openPath.value = null;
  newFile.value = false;
  draft.value = '';
  savedDraft.value = '';
  diff.value = null;
}

function enterDir(path: string): void {
  currentDir.value = path;
  closeEditor();
}

function openEntry(row: WorkspaceConfigEntry): void {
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

async function createFile(): Promise<void> {
  const value = await promptAction({
    title: '新建配置文件',
    description: '输入工作区内的相对路径。',
    initialValue: currentDir.value ? `${currentDir.value}/` : '',
    placeholder: '例如 knowledge/faq.md',
    confirmText: '打开编辑器',
    validate: (input) => {
      const text = input.trim();
      if (!text) return '路径不能为空';
      if (text.startsWith('/') || text.startsWith('.')) return '请输入不以点或斜杠开头的相对路径';
      if (text.endsWith('/')) return '不能以 / 结尾';
      if (/(^|\/)\.\.?($|\/)/.test(text)) return '不能包含 . 或 ..';
      return true;
    },
  });
  if (value === null) return;
  newFile.value = true;
  openPath.value = value.trim();
  draft.value = '';
  savedDraft.value = '';
}

const saveMutation = useMutation({
  mutationFn: () => saveWorkspaceConfigFile({
    agentName: props.agentName,
    scopeType: scopeType.value,
    scopeId: scopeId.value,
    path: openPath.value ?? '',
    content: draft.value,
    expectedVersion: newFile.value ? null : (file.value?.version ?? null),
    changeNote: changeNote.value || null,
  }),
  onSuccess: async (result) => {
    savedDraft.value = draft.value;
    newFile.value = false;
    changeNote.value = '';
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
    notifySuccess(
      `已保存 r${result.revision}`,
      '配置将在下一次 Agent 调用时生效',
    );
  },
  onError: (error) => notifyFailure(error, '保存配置失败'),
});

function actionLabel(value: string): string {
  const labels: Record<string, string> = {
    EDIT: '编辑',
    SAVE: '保存',
    DELETE: '删除',
    RESTORE: '恢复',
    IMPORT: '导入',
  };
  return labels[value] ?? value;
}

const deleteMutation = useMutation({
  mutationFn: (path: string) => deleteWorkspaceConfigFile(
    props.agentName, scopeType.value, scopeId.value, path,
  ),
  onSuccess: async (result) => {
    if (openPath.value === result.path || openPath.value?.startsWith(`${result.path}/`)) {
      closeEditor();
    }
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
    notifySuccess(`已删除 ${result.deletedFiles} 个文件`, `r${result.revision}`);
  },
  onError: (error) => notifyFailure(error, '删除配置失败'),
});

const rollbackMutation = useMutation({
  mutationFn: (version: WorkspaceConfigVersionRow) => rollbackWorkspaceConfigFile({
    agentName: props.agentName,
    scopeType: scopeType.value,
    scopeId: scopeId.value,
    path: openPath.value ?? '',
    versionId: version.versionId,
    expectedVersion: file.value?.version ?? null,
    changeNote: `恢复版本 ${version.versionId}`,
  }),
  onSuccess: async (result) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
    notifySuccess(`已恢复为 r${result.revision}`, '下一次 Agent 调用生效');
  },
  onError: (error) => notifyFailure(error, '恢复版本失败'),
});

const diffMutation = useMutation({
  mutationFn: () => diffWorkspaceConfigVersions(
    props.agentName,
    scopeType.value,
    scopeId.value,
    openPath.value ?? '',
    fromVersionId.value,
    toVersionId.value,
  ),
  onSuccess: (value) => {
    diff.value = value;
  },
  onError: (error) => notifyFailure(error, '生成 diff 失败'),
});

const migrateMutation = useMutation({
  mutationFn: (input: { source: 'LOCAL'; dryRun: boolean }) =>
    migrateWorkspaceConfig({ agentName: props.agentName, ...input }),
  onSuccess: async (result) => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.workspaceAll });
    notifySuccess(
      result.dryRun ? '迁移预检完成' : '迁移完成',
      `可导入 ${result.imported}，跳过 ${result.skipped}`,
    );
    if (result.warnings.length) {
      await alertAction({
        title: '迁移提示',
        message: result.dryRun ? '预检已完成，需要注意以下内容：' : '迁移已完成，需要注意以下内容：',
        items: result.warnings,
        tone: 'warning',
        confirmText: '知道了',
      });
    }
  },
  onError: (error) => notifyFailure(error, '迁移失败'),
});

async function confirmDelete(entry: WorkspaceConfigEntry): Promise<void> {
  const ok = await confirmDeleteAction({
    entity: entry.directory ? '目录配置' : '配置文件',
    name: entry.path,
    detail: entry.directory
      ? '版本对象仍会保留，可在历史中恢复。'
      : '删除后将从当前配置中移除，并在下一次智能体调用时生效。',
  });
  if (!ok) return;
  deleteMutation.mutate(entry.path);
}

const busy = computed(() =>
  saveMutation.isPending.value
  || deleteMutation.isPending.value
  || rollbackMutation.isPending.value
  || migrateMutation.isPending.value);
const scopeOptions = computed(() => workspaceUsers.value ?? []);
</script>

<template>
  <PageHeader :title="`${displayNameOf(agentName)}工作区`">
    <template #actions>
      <el-button :disabled="busy" @click="refresh">刷新</el-button>
      <el-button @click="router.push(harnessLink(agentName))">编排配置</el-button>
      <el-button @click="router.push(chatLink(agentName))">去对话</el-button>
      <el-button @click="router.push('/workspace')">← 返回工作区列表</el-button>
    </template>
  </PageHeader>

  <WorkspaceLocalPanel
    v-if="localMode"
    :agent-name="agentName"
  />

  <template v-else>
    <div class="view-switch">
      <el-radio-group v-model="viewMode">
        <el-radio-button value="CONFIG">可维护配置</el-radio-button>
        <el-radio-button value="RUNTIME">运行态文件</el-radio-button>
        <el-radio-button value="CHANGES">改动记录</el-radio-button>
      </el-radio-group>
      <span class="hint">
        {{ viewMode === 'CONFIG'
          ? 'AGENTS.md、tools.json、subagents/、knowledge/、skills/ 可维护'
          : viewMode === 'RUNTIME'
            ? '会话沙箱快照与运行态记忆，仅供查看'
            : 'Harness Agent 每一轮修改过的代码，按文件查看修改前后对照' }}
      </span>
    </div>

    <WorkspaceRuntimePanel
      v-if="viewMode === 'RUNTIME'"
      :agent-name="agentName"
    />

    <WorkspaceCodeChangesPanel
      v-else-if="viewMode === 'CHANGES'"
      :agent-name="agentName"
    />

    <div v-else class="stack">
    <PaneCard v-if="agents && !selectedAgent" title="找不到这个 Agent">
      <EmptyState title="地址里的 Agent 不在 HARNESS 工作区清单中" />
    </PaneCard>

    <PaneCard v-else title="配置信息">
      <MetadataTable :items="agentKv" label-width="128px" />
      <AppNote>
        保存后将在下一次 Agent 调用时生效。
      </AppNote>
    </PaneCard>

    <PaneCard title="配置范围">
      <div class="scope">
        <el-radio-group v-model="scopeType">
          <el-radio-button value="AGENT">Agent 基线</el-radio-button>
          <el-radio-button value="USER">用户覆盖</el-radio-button>
        </el-radio-group>
        <el-select
          v-if="scopeType === 'USER'"
          v-model="scopeUserId"
          filterable
          allow-create
          placeholder="选择或输入 userId"
          style="width: 320px"
        >
          <el-option
            v-for="row in scopeOptions"
            :key="row.userId"
            :label="row.userId"
            :value="row.userId"
          >
            <span class="opt">
              <span class="mono">{{ row.userId }}</span>
              <span class="hint">{{ row.runs }} 次 · {{ formatRelative(row.lastActiveMs) }}</span>
            </span>
          </el-option>
        </el-select>
      </div>
    </PaneCard>

    <PaneCard title="数据导入" right="可重复执行">
      <div class="migrate">
        <el-button
          size="small"
          :loading="migrateMutation.isPending.value"
          @click="migrateMutation.mutate({ source: 'LOCAL', dryRun: true })"
        >
          本地数据预检
        </el-button>
        <el-button
          size="small"
          :loading="migrateMutation.isPending.value"
          @click="migrateMutation.mutate({ source: 'LOCAL', dryRun: false })"
        >
          导入本地数据
        </el-button>
      </div>
    </PaneCard>

    <section class="loc">
      <nav class="crumbs" aria-label="配置路径">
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
      :title="currentDir ? `${currentDir}/` : '配置根目录'"
      :count="entries.length"
      :loading="dirLoading && entries.length === 0"
    >
      <EmptyState
        v-if="dirError"
        title="读不到配置目录"
        :hint="messageOf(dirError)"
      />
      <EmptyState v-else-if="entries.length === 0" title="这个目录还没有配置文件" />
      <el-table v-else :data="entries">
        <el-table-column label="名称" min-width="260" show-overflow-tooltip>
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
        <el-table-column label="版本" width="90" align="right">
          <template #default="{ row }">
            <span class="mono">{{ row.directory ? '—' : `v${row.version}` }}</span>
          </template>
        </el-table-column>
        <el-table-column label="SHA-256" width="150" show-overflow-tooltip>
          <template #default="{ row }">
            <span class="mono hint">{{ row.sha256?.slice(0, 12) ?? '—' }}</span>
          </template>
        </el-table-column>
        <el-table-column label="最近修改" width="150">
          <template #default="{ row }">
            {{ row.updatedAtMs ? formatRelative(new Date(row.updatedAtMs).toISOString()) : '—' }}
          </template>
        </el-table-column>
        <el-table-column label="操作" width="130" align="right">
          <template #default="{ row }">
            <el-button link size="small" @click="openEntry(row)">
              {{ row.directory ? '进入' : '打开' }}
            </el-button>
            <el-button link type="danger" size="small" @click="confirmDelete(row)">删除</el-button>
          </template>
        </el-table-column>
      </el-table>
    </TableCard>

    <template v-else>
      <TableCard :title="openPath" :loading="fileLoading && !newFile">
        <template #actions>
          <AppBadge v-if="newFile" variant="wait">尚未写入</AppBadge>
          <AppBadge v-else variant="managed">v{{ file?.version }}</AppBadge>
          <el-button
            size="small"
            :loading="saveMutation.isPending.value"
            :disabled="!dirty || busy"
            @click="saveMutation.mutate()"
          >
            保存
          </el-button>
          <el-button size="small" @click="closeEditor">返回目录</el-button>
        </template>

        <EmptyState v-if="fileError" title="读不到配置文件" :hint="messageOf(fileError)" />
        <div v-else class="editor">
          <AppNote v-if="file?.truncated">内容已被截断，请勿直接保存。</AppNote>
          <el-input
            v-model="draft"
            type="textarea"
            :rows="24"
            resize="vertical"
            class="mono-input"
            placeholder="Markdown / JSON / YAML"
          />
          <div class="editor__meta">
            <span>{{ formatBytes(draftBytes) }}</span>
            <span v-if="dirty" class="dirty">有未保存改动</span>
            <span v-else class="hint">与服务端一致</span>
            <el-input
              v-model="changeNote"
              placeholder="变更说明（可选）"
              style="max-width: 320px"
            />
          </div>
        </div>
      </TableCard>

      <TableCard
        v-if="!newFile"
        title="版本历史"
        :count="(versions ?? []).length"
        :loading="versionsLoading"
      >
        <template #actions>
          <el-select v-model="fromVersionId" placeholder="起始版本" style="width: 190px">
            <el-option
              v-for="row in versions ?? []"
              :key="row.versionId"
              :label="`r${row.revision} ${actionLabel(row.action)}`"
              :value="row.versionId"
            />
          </el-select>
          <span class="hint">→</span>
          <el-select v-model="toVersionId" placeholder="目标版本" style="width: 190px">
            <el-option
              v-for="row in versions ?? []"
              :key="row.versionId"
              :label="`r${row.revision} ${actionLabel(row.action)}`"
              :value="row.versionId"
            />
          </el-select>
          <el-button
            size="small"
            :loading="diffMutation.isPending.value"
            :disabled="!fromVersionId || !toVersionId"
            @click="diffMutation.mutate()"
          >
            对比
          </el-button>
        </template>

        <el-table :data="versions ?? []" size="small">
          <el-table-column label="版本" width="100">
            <template #default="{ row }"><span class="mono">r{{ row.revision }}</span></template>
          </el-table-column>
          <el-table-column label="动作" width="100">
            <template #default="{ row }">{{ actionLabel(row.action) }}</template>
          </el-table-column>
          <el-table-column label="实体版本" width="100">
            <template #default="{ row }"><span class="mono">v{{ row.entityVersion }}</span></template>
          </el-table-column>
          <el-table-column label="大小" width="100">
            <template #default="{ row }">{{ formatBytes(row.sizeBytes) }}</template>
          </el-table-column>
          <el-table-column label="操作人" width="130">
            <template #default="{ row }">{{ row.createdBy ?? '—' }}</template>
          </el-table-column>
          <el-table-column label="时间" width="160">
            <template #default="{ row }">
              {{ formatRelative(new Date(row.createdAtMs).toISOString()) }}
            </template>
          </el-table-column>
          <el-table-column prop="changeNote" label="变更说明" min-width="180" show-overflow-tooltip />
          <el-table-column label="操作" width="90" align="right">
            <template #default="{ row }">
              <el-button
                link
                size="small"
                :disabled="busy"
                @click="rollbackMutation.mutate(row)"
              >
                恢复
              </el-button>
            </template>
          </el-table-column>
        </el-table>

        <div v-if="diff" class="diff">
          <div class="diff__sum">
            +{{ diff.addedLines }} / -{{ diff.removedLines }}
          </div>
          <pre>{{ diff.unifiedDiff.join('\n') }}</pre>
        </div>
      </TableCard>
    </template>
    </div>
  </template>
</template>

<style scoped>
.stack {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
}
.view-switch {
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding: var(--s3) var(--s5);
  background: var(--panel);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.scope,
.migrate {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex-wrap: wrap;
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
.editor__meta {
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
.diff {
  margin-top: var(--s3);
}
.diff__sum {
  margin-bottom: var(--s2);
  font-family: var(--mono);
  font-size: 12px;
  color: var(--t3);
}
.diff pre {
  max-height: 360px;
  overflow: auto;
  padding: var(--s3);
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--bg);
  font-family: var(--mono);
  font-size: 12px;
  white-space: pre-wrap;
}
</style>
