<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { type UploadFile, type UploadUserFile } from 'element-plus';
import {
  deleteRagDocument,
  getRagChunks,
  getRagDocument,
  getRagStats,
  getWikiSyncStatus,
  importRagDocument,
  listRagIngestionTasks,
  listRagDocuments,
  triggerWikiSync,
  uploadRagDocument,
  type RagDocument,
  type RagIngestionTask,
  type RagIngestionTaskStatus,
} from '@/api/rag';
import {
  platformGovernanceApi,
  type AgentMember,
} from '@/api/platformGovernance';
import AppBadge from '@/components/ui/AppBadge.vue';
import DataPager from '@/components/ui/DataPager.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import PageHeader from '@/components/ui/PageHeader.vue';
import TableCard from '@/components/ui/TableCard.vue';
import { confirmDeleteAction, messageOf, notifyFailure, notifySuccess } from '@/features/controlplane/feedback';
import { confirmAction } from '@/features/controlplane/confirmation';
import { friendlyIngestionTaskError } from '@/features/knowledge/ingestionError';
import {
  AUTH_DISABLED,
  PLATFORM_PERMISSION_WILDCARD,
  readCurrentUserId,
  readCurrentUsername,
  readPlatformPermissions,
} from '@/lib/auth';
import { formatDateTime, formatRelative } from '@/lib/format';
import { queryKeys } from '@/lib/queryKeys';
import { useDebounce } from '@/lib/useDebounce';
import { usePageActive } from '@/lib/usePageActive';

interface ImportItem {
  name: string;
  state: 'waiting' | 'running' | 'success' | 'error';
  message: string;
}

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const pageActive = usePageActive();
const currentUserId = readCurrentUserId();
const currentUsername = readCurrentUsername();
const canManageAllDocuments = AUTH_DISABLED
  || (readPlatformPermissions()?.has(PLATFORM_PERMISSION_WILDCARD) ?? false);

const { data: platformMembers } = useQuery<AgentMember[]>({
  queryKey: queryKeys.platformMembers,
  queryFn: platformGovernanceApi.listMembers,
  enabled: computed(() => pageActive.value && canManageAllDocuments),
});
const ownerNameById = computed(() => new Map(
  (platformMembers.value ?? []).map((member) => [
    String(member.userId),
    member.displayName?.trim() || member.username,
  ]),
));

const page = ref(1);
const pageSize = ref(10);
const keywordInput = ref('');
const keyword = useDebounce(keywordInput, 250);
const docType = ref('');
const selectedId = ref(typeof route.query.document === 'string' ? route.query.document : '');
const detailOpen = ref(Boolean(selectedId.value));
const tasksOpen = ref(false);
const uploadOpen = ref(false);
const uploadTab = ref<'file' | 'location'>('file');
const uploadFiles = ref<UploadUserFile[]>([]);
const importLocation = ref('');
const importItems = ref<ImportItem[]>([]);
const importing = ref(false);

const filter = computed(() => ({
  keyword: keyword.value ?? '',
  docType: docType.value,
  page: page.value,
  size: pageSize.value,
}));

watch([keyword, docType], () => {
  page.value = 1;
});

const {
  data: documents,
  isLoading: documentsLoading,
  error: documentsError,
  refetch: refetchDocuments,
} = useQuery({
  queryKey: computed(() => queryKeys.ragDocuments(filter.value)),
  queryFn: () => listRagDocuments(filter.value),
  enabled: pageActive,
});

const {
  data: stats,
  isLoading: statsLoading,
  refetch: refetchStats,
} = useQuery({
  queryKey: queryKeys.ragStats,
  queryFn: getRagStats,
  enabled: pageActive,
});

const {
  data: wiki,
  refetch: refetchWiki,
} = useQuery({
  queryKey: queryKeys.ragWikiStatus,
  queryFn: getWikiSyncStatus,
  enabled: pageActive,
  refetchInterval: (query) => {
    const value = query.state.data as { running?: boolean } | undefined;
    return pageActive.value && value?.running ? 3_000 : false;
  },
});

const {
  data: ingestionTaskPage,
  isLoading: ingestionTasksLoading,
  isFetching: ingestionTasksFetching,
  refetch: refetchIngestionTasks,
} = useQuery({
  queryKey: queryKeys.ragIngestionTasks,
  queryFn: () => listRagIngestionTasks({ page: 1, size: 20 }),
  enabled: pageActive,
  refetchInterval: (query) => {
    const page = query.state.data as {
      items?: Array<{ status: RagIngestionTaskStatus }>;
    } | undefined;
    const active = page?.items?.some((task) => !terminalTask(task.status)) ?? false;
    return pageActive.value && active ? 2_000 : false;
  },
});

const {
  data: selectedDocument,
  isLoading: detailLoading,
  error: detailError,
  refetch: refetchDocument,
} = useQuery({
  queryKey: computed(() => queryKeys.ragDocument(selectedId.value)),
  queryFn: () => getRagDocument(selectedId.value),
  enabled: computed(() => pageActive.value && Boolean(selectedId.value)),
});

const {
  data: chunks,
  isLoading: chunksLoading,
  error: chunksError,
} = useQuery({
  queryKey: computed(() => queryKeys.ragChunks(selectedId.value)),
  queryFn: () => getRagChunks(selectedId.value),
  enabled: computed(() => pageActive.value && Boolean(selectedId.value)),
});

const rows = computed(() => documents.value?.items ?? []);
const total = computed(() => documents.value?.total ?? 0);
const ingestionTasks = computed(() => ingestionTaskPage.value?.items ?? []);
const syncRunning = computed(() => Boolean(wiki.value?.running));
const wikiFooter = computed(() => {
  if (!wiki.value) return '尚未执行同步';
  if (wiki.value.lastSyncAt) return `最近 ${formatDateTime(wiki.value.lastSyncAt)}`;
  if (wiki.value.lastSyncStatus === 'FAILED') {
    return wiki.value.lastSyncMessage || '上次同步失败';
  }
  return '最近同步时间暂无';
});
const sourceOptions = [
  { value: 'upload', label: '上传文档' },
  { value: 'wiki', label: 'Wiki' },
];

const activeTaskCount = computed(
  () => ingestionTasks.value.filter((task) => !terminalTask(task.status)).length,
);
const failedTaskCount = computed(
  () => ingestionTasks.value.filter((task) => task.status === 'FAILED').length,
);
const taskBadge = computed<{ text: string; variant: 'wait' | 'err' } | null>(() => {
  if (activeTaskCount.value > 0) {
    return { text: `处理中 ${activeTaskCount.value}`, variant: 'wait' };
  }
  if (failedTaskCount.value > 0) {
    return { text: `失败 ${failedTaskCount.value}`, variant: 'err' };
  }
  return null;
});
const taskSummary = computed(() => {
  if (activeTaskCount.value > 0) {
    return `当前有 ${activeTaskCount.value} 个任务正在处理，完成后会自动出现在文档列表。`;
  }
  if (failedTaskCount.value > 0) {
    return `有 ${failedTaskCount.value} 个任务处理失败，请根据失败原因重新提交。`;
  }
  if (ingestionTasks.value.length > 0) return '最近提交的文档任务已全部处理完成。';
  return '提交文档后，可在这里查看解析和入库进度。';
});

const refreshAll = async () => {
  await Promise.all([
    refetchDocuments(),
    refetchStats(),
    refetchWiki(),
    refetchIngestionTasks(),
  ]);
};

const invalidateAll = async () => {
  await queryClient.invalidateQueries({ queryKey: ['rag'] });
};

const observedTerminalTasks = new Set<string>();
watch(ingestionTasks, (tasks) => {
  let newlyCompleted = false;
  for (const task of tasks) {
    if (terminalTask(task.status) && !observedTerminalTasks.has(task.taskId)) {
      observedTerminalTasks.add(task.taskId);
      newlyCompleted = true;
    }
  }
  if (newlyCompleted) {
    void invalidateAll();
  }
});

const deleting = useMutation({
  mutationFn: (documentId: string) => deleteRagDocument(documentId),
  onSuccess: async () => {
    notifySuccess('文档已删除');
    closeDetail();
    await invalidateAll();
  },
  onError: (error) => notifyFailure(error, '删除文档失败'),
});

const syncing = useMutation({
  mutationFn: (full: boolean) => triggerWikiSync(full),
  onSuccess: async (_, full) => {
    notifySuccess(full ? '已提交全量同步' : '已提交同步更新');
    await invalidateAll();
  },
  onError: (error) => notifyFailure(error, '触发 Wiki 同步失败'),
});

function openDocument(row: RagDocument) {
  selectedId.value = row.documentId;
  detailOpen.value = true;
  void router.replace({ query: { ...route.query, document: row.documentId } });
}

function closeDetail() {
  detailOpen.value = false;
  selectedId.value = '';
  const next = { ...route.query };
  delete next.document;
  void router.replace({ query: next });
}

async function confirmDelete(row: RagDocument) {
  const title = documentTitle(row);
  const ok = await confirmDeleteAction({
    entity: '知识库文档',
    name: title,
    detail: '它在知识库中的全部内容片段会一并移除，操作不可恢复。',
  });
  if (!ok) return;
  deleting.mutate(row.documentId);
}

async function confirmWikiSync(full: boolean) {
  if (full) {
    const ok = await confirmAction({
      title: '全量同步 Wiki',
      message: '确认执行全量同步吗？',
      detail: '全量同步会重新读取 Wiki 中的全部页面，并移除已经不存在的页面。同步耗时可能较长。',
      confirmText: '开始全量同步',
      tone: 'warning',
    });
    if (!ok) return;
  }
  syncing.mutate(full);
}

function openUpload() {
  uploadFiles.value = [];
  importLocation.value = '';
  importItems.value = [];
  uploadTab.value = 'file';
  uploadOpen.value = true;
}

function onFilesChanged(_file: UploadFile, files: UploadUserFile[]) {
  uploadFiles.value = files;
}

function removeFile(file: UploadUserFile) {
  uploadFiles.value = uploadFiles.value.filter((item) => item.uid !== file.uid);
}

function updateItem(name: string, patch: Partial<ImportItem>) {
  const index = importItems.value.findIndex((item) => item.name === name);
  if (index >= 0) importItems.value[index] = { ...importItems.value[index], ...patch };
}

async function submitFiles() {
  if (!uploadFiles.value.length || importing.value) return;
  importing.value = true;
  importItems.value = uploadFiles.value.map((item) => ({
    name: item.name,
    state: 'waiting',
    message: '等待处理',
  }));
  let succeeded = 0;
  for (const item of uploadFiles.value) {
    const raw = item.raw;
    if (!raw) {
      updateItem(item.name, { state: 'error', message: '无法读取文件内容' });
      continue;
    }
    updateItem(item.name, { state: 'running', message: '正在上传到处理队列…' });
    try {
      await uploadRagDocument(raw);
      succeeded += 1;
      updateItem(item.name, {
        state: 'success',
        message: '已提交，文档正在后台处理，可在状态列表查看',
      });
    } catch (error) {
      updateItem(item.name, {
        state: 'error',
        message: messageOf(error),
      });
    }
  }
  importing.value = false;
  if (succeeded > 0) {
    notifySuccess(`已提交 ${succeeded} 个文档，后台正在处理`);
    uploadFiles.value = [];
    uploadOpen.value = false;
    await refetchIngestionTasks();
    tasksOpen.value = true;
    await invalidateAll();
  }
}

async function submitLocation() {
  const location = importLocation.value.trim();
  if (!location || importing.value) return;
  importing.value = true;
  importItems.value = [{ name: location, state: 'running', message: '正在提交后台任务…' }];
  try {
    await importRagDocument(location);
    updateItem(location, {
      state: 'success',
      message: '已提交，文档正在后台处理，可在状态列表查看',
    });
    notifySuccess('文档已提交后台处理');
    importLocation.value = '';
    uploadOpen.value = false;
    await refetchIngestionTasks();
    tasksOpen.value = true;
    await invalidateAll();
  } catch (error) {
    updateItem(location, {
      state: 'error',
      message: messageOf(error),
    });
  } finally {
    importing.value = false;
  }
}

function sourceLabel(row: RagDocument): string {
  if (row.docType === 'wiki') return row.spaceName || row.spaceKey || 'Wiki';
  const ownerName = row.ownerName?.trim()
    || (row.ownerUserId ? ownerNameById.value.get(row.ownerUserId) : '')
    || (
      row.ownerUserId
      && (row.ownerUserId === currentUserId || row.ownerUserId === currentUsername)
        ? currentUsername
        : ''
    );
  if (ownerName) return `上传人 ${ownerName}`;
  return row.ownerUserId ? '上传人信息待同步' : '本地文件';
}

function documentTitle(row: RagDocument): string {
  return withoutLegacyChunkSuffix(row.title || row.sourceFileName || '未命名文档');
}

function withoutLegacyChunkSuffix(value: string): string {
  return value.replace(/\s+-\s*片段\s*\d+\s*$/u, '').trim() || '未命名文档';
}

function typeText(row: RagDocument): string {
  return row.docType === 'wiki' ? 'Wiki' : '上传';
}

function typeTone(row: RagDocument): 'harness' | 'managed' {
  return row.docType === 'wiki' ? 'harness' : 'managed';
}

function canModify(row: Pick<RagDocument, 'ownerUserId'>): boolean {
  return canManageAllDocuments
    || Boolean(currentUserId && row.ownerUserId === currentUserId);
}

function accessText(row: Pick<RagDocument, 'ownerUserId'>): string {
  return canModify(row) ? '可维护' : '只读';
}

function accessTone(row: Pick<RagDocument, 'ownerUserId'>): 'off' | 'ok' {
  return canModify(row) ? 'ok' : 'off';
}

const TASK_STATUS_LABELS: Record<RagIngestionTaskStatus, string> = {
  QUEUED: '排队中',
  PARSING: '解析文档',
  ANALYZING_MEDIA: '分析图文视频',
  EMBEDDING: '向量化',
  INDEXING: '写入知识库',
  SUCCEEDED: '已完成',
  FAILED: '失败',
};

function terminalTask(status: RagIngestionTaskStatus): boolean {
  return status === 'SUCCEEDED' || status === 'FAILED';
}

function taskStatusLabel(status: RagIngestionTaskStatus): string {
  return TASK_STATUS_LABELS[status] ?? '处理中';
}

function taskStatusTone(status: RagIngestionTaskStatus): 'wait' | 'react' | 'ok' | 'err' {
  if (status === 'SUCCEEDED') return 'ok';
  if (status === 'FAILED') return 'err';
  return status === 'QUEUED' ? 'wait' : 'react';
}

function taskDetail(task: RagIngestionTask): string {
  if (task.status === 'FAILED') {
    return friendlyIngestionTaskError(task);
  }
  if (task.status === 'SUCCEEDED') {
    return `已生成 ${task.chunksIndexed} 个内容片段`;
  }
  return task.message || '等待后台处理';
}

const wikiSyncText = computed(() => {
  if (wiki.value?.running) return '同步中';
  const labels: Record<string, string> = {
    SUCCESS: '已完成',
    FAILED: '同步失败',
    RUNNING: '同步中',
    NEVER: '尚未同步',
  };
  const status = wiki.value?.lastSyncStatus;
  return status ? (labels[status] ?? '状态未知') : '尚未同步';
});

function openSource(url: string | null) {
  if (!url) return;
  window.open(url, '_blank', 'noopener,noreferrer');
}

onMounted(() => {
  if (selectedId.value) detailOpen.value = true;
});
</script>

<template>
  <PageHeader
    title="文档管理"
    subtitle="管理 Wiki 与上传文档，查看内容片段和最近一次同步状态。"
  >
    <template #actions>
      <el-button :loading="syncing.isPending.value" :disabled="syncRunning" @click="confirmWikiSync(false)">
        同步更新
      </el-button>
      <el-button :loading="syncing.isPending.value" :disabled="syncRunning" @click="confirmWikiSync(true)">
        全量同步
      </el-button>
      <el-button type="primary" @click="openUpload">添加文档</el-button>
    </template>
  </PageHeader>

  <section class="metrics" aria-label="知识库概览">
    <MetricCard
      label="文档"
      :value="String(stats?.documentCount ?? (statsLoading ? '—' : 0))"
      unit="篇"
      :footer="`Wiki ${stats?.documentsByType?.wiki ?? 0} · 上传 ${stats?.documentsByType?.upload ?? 0}`"
    />
    <MetricCard
      label="内容片段"
      :value="String(stats?.chunkCount ?? (statsLoading ? '—' : 0))"
      unit="个"
      footer="用于知识问答检索"
    />
    <MetricCard
      label="Wiki 同步"
      :value="wikiSyncText"
      :badge="{
        text: wiki?.running ? '进行中' : (wiki?.lastSyncStatus === 'SUCCESS' ? '正常' : '待检查'),
        variant: wiki?.running ? 'wait' : (wiki?.lastSyncStatus === 'SUCCESS' ? 'ok' : 'off'),
      }"
      :footer="wikiFooter"
    />
  </section>

  <FilterBar :result="{ count: total, noun: '篇文档' }">
    <FilterField label="关键字" width="300px">
      <el-input v-model="keywordInput" clearable placeholder="标题、正文或文件名" />
    </FilterField>
    <FilterField label="文档来源" width="180px">
      <el-select v-model="docType" clearable placeholder="全部来源">
        <el-option
          v-for="item in sourceOptions"
          :key="item.value"
          :label="item.label"
          :value="item.value"
        />
      </el-select>
    </FilterField>
    <template #actions>
      <el-button :disabled="!keywordInput && !docType" @click="keywordInput = ''; docType = ''">
        重置
      </el-button>
    </template>
  </FilterBar>

  <TableCard title="文档列表" :loading="documentsLoading">
    <template #actions>
      <div class="task-entry">
        <AppBadge v-if="taskBadge" :variant="taskBadge.variant">
          {{ taskBadge.text }}
        </AppBadge>
        <el-button @click="tasksOpen = true">
          处理任务 {{ ingestionTaskPage?.total ?? 0 }}
        </el-button>
      </div>
    </template>
    <EmptyState
      v-if="documentsError"
      title="文档列表暂时无法加载"
      :hint="(documentsError as Error).message"
    >
      <template #action>
        <el-button @click="refreshAll">重新加载</el-button>
      </template>
    </EmptyState>
    <EmptyState
      v-else-if="!rows.length"
      :title="keywordInput || docType ? '没有匹配的文档' : '知识库还是空的'"
      :hint="keywordInput || docType
        ? '清除筛选或换一个关键词再试。'
        : '可以上传本地文件，或执行一次 Wiki 同步。'"
    >
      <template #action>
        <el-button v-if="keywordInput || docType" @click="keywordInput = ''; docType = ''">清除筛选</el-button>
        <el-button v-else type="primary" @click="openUpload">添加第一篇文档</el-button>
      </template>
    </EmptyState>

    <template v-else>
      <el-table :data="rows" row-key="documentId" highlight-current-row @row-click="openDocument">
        <el-table-column label="文档" min-width="300">
          <template #default="{ row }">
            <button
              class="doc-link"
              type="button"
              :title="documentTitle(row)"
              @click.stop="openDocument(row)"
            >
              {{ documentTitle(row) }}
            </button>
          </template>
        </el-table-column>
        <el-table-column label="来源" min-width="190">
          <template #default="{ row }">
            <AppBadge :variant="typeTone(row)">{{ typeText(row) }}</AppBadge>
            <div class="cell-sub">{{ sourceLabel(row) }}</div>
          </template>
        </el-table-column>
        <el-table-column label="维护权限" width="110">
          <template #default="{ row }">
            <AppBadge :variant="accessTone(row)">{{ accessText(row) }}</AppBadge>
          </template>
        </el-table-column>
        <el-table-column label="入库时间" width="150">
          <template #default="{ row }">
            {{ row.ingestedAt ? formatRelative(row.ingestedAt) : '—' }}
          </template>
        </el-table-column>
        <el-table-column label="操作" width="150" fixed="right">
          <template #default="{ row }">
            <el-button link type="primary" @click.stop="openDocument(row)">查看详情</el-button>
            <el-button
              v-if="canModify(row)"
              link
              type="danger"
              @click.stop="confirmDelete(row)"
            >
              删除
            </el-button>
          </template>
        </el-table-column>
      </el-table>
      <DataPager
        v-model:page="page"
        v-model:page-size="pageSize"
        :total="total"
        :disabled="documentsLoading"
      />
    </template>
  </TableCard>

  <el-drawer
    v-model="tasksOpen"
    title="文档处理任务"
    size="min(780px, 92vw)"
    destroy-on-close
  >
    <div class="task-drawer">
      <header class="task-drawer__hd">
        <div class="task-drawer__summary">
          <AppBadge v-if="taskBadge" :variant="taskBadge.variant">
            {{ taskBadge.text }}
          </AppBadge>
          <p>{{ taskSummary }}</p>
        </div>
        <el-button
          :loading="ingestionTasksFetching"
          @click="refetchIngestionTasks"
        >
          刷新状态
        </el-button>
      </header>

      <TableCard :loading="ingestionTasksLoading">
        <EmptyState
          v-if="!ingestionTasks.length"
          title="还没有文档处理任务"
          hint="添加文档后，可在这里查看处理进度和失败原因。"
        />
        <el-table v-else :data="ingestionTasks" row-key="taskId">
          <el-table-column label="文档" min-width="220">
            <template #default="{ row }">
              <b class="task-name" :title="row.sourceName">{{ row.sourceName }}</b>
              <div class="cell-sub">上传人 {{ row.ownerName || '未知' }}</div>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="130">
            <template #default="{ row }">
              <AppBadge :variant="taskStatusTone(row.status)">
                {{ taskStatusLabel(row.status) }}
              </AppBadge>
            </template>
          </el-table-column>
          <el-table-column label="处理信息" min-width="220">
            <template #default="{ row }">
              <span :class="{ 'task-error': row.status === 'FAILED' }">
                {{ taskDetail(row) }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="更新时间" width="130">
            <template #default="{ row }">
              {{ formatRelative(row.updatedAtMs) }}
            </template>
          </el-table-column>
        </el-table>
      </TableCard>
    </div>
  </el-drawer>

  <el-drawer
    v-model="detailOpen"
    size="min(760px, 92vw)"
    title="文档详情"
    destroy-on-close
    @closed="closeDetail"
  >
    <div v-if="detailLoading" class="drawer-state">正在读取文档详情…</div>
    <el-alert
      v-else-if="detailError"
      type="error"
      :closable="false"
      show-icon
      title="文档详情加载失败"
      :description="(detailError as Error).message"
    >
      <template #default>
        <el-button size="small" @click="refetchDocument">重试</el-button>
      </template>
    </el-alert>
    <EmptyState
      v-else-if="!selectedDocument"
      title="没有找到这篇文档"
      hint="文档可能已被删除，请关闭详情后刷新列表。"
    />
    <template v-else-if="selectedDocument">
      <header class="detail-hd">
        <div>
          <h2>{{ documentTitle(selectedDocument) }}</h2>
        </div>
        <el-button
          v-if="selectedDocument.sourceUrl"
          @click="openSource(selectedDocument.sourceUrl)"
        >
          打开原始文档
        </el-button>
      </header>
      <dl class="meta">
        <div><dt>来源</dt><dd>{{ sourceLabel(selectedDocument) }}</dd></div>
        <div><dt>维护权限</dt><dd>{{ accessText(selectedDocument) }}</dd></div>
        <div><dt>最近入库</dt><dd>{{ formatDateTime(selectedDocument.ingestedAt) }}</dd></div>
        <div><dt>Wiki 修改</dt><dd>{{ selectedDocument.lastModified || '—' }}</dd></div>
      </dl>
      <section v-if="selectedDocument.summary" class="summary">
        <h3>文档摘要</h3>
        <p>{{ selectedDocument.summary }}</p>
      </section>
      <section class="chunks">
        <div class="section-hd">
          <h3>内容预览</h3>
          <span>{{ chunks?.length ?? 0 }} 个片段</span>
        </div>
        <p v-if="chunksLoading" class="drawer-state">正在读取内容片段…</p>
        <el-alert
          v-else-if="chunksError"
          type="error"
          :closable="false"
          :title="(chunksError as Error).message"
        />
        <EmptyState
          v-else-if="!chunks?.length"
          title="暂无内容片段"
          hint="文档可能仍在处理，或没有解析出可展示的正文内容。"
        />
        <el-collapse v-else>
          <el-collapse-item
            v-for="chunk in chunks"
            :key="chunk.chunkId"
            :name="chunk.chunkId"
          >
            <template #title>
              <span class="chunk-title">
                <b>片段 {{ (chunk.chunkIndex ?? 0) + 1 }}</b>
                <span>{{ chunk.content.length }} 字</span>
              </span>
            </template>
            <pre class="chunk-body">{{ chunk.content }}</pre>
          </el-collapse-item>
        </el-collapse>
      </section>
    </template>
  </el-drawer>

  <el-dialog
    v-model="uploadOpen"
    width="min(760px, calc(100vw - 32px))"
    title="添加知识库文档"
    :show-close="!importing"
    :close-on-click-modal="!importing"
    :close-on-press-escape="!importing"
  >
    <el-tabs v-model="uploadTab">
      <el-tab-pane label="上传文件" name="file">
        <el-upload
          class="knowledge-upload"
          v-model:file-list="uploadFiles"
          drag
          multiple
          accept=".pdf,.doc,.docx,.md,.txt,.csv,.json,.html,.htm,.png,.jpg,.jpeg,.webp,.gif,.bmp,.mp4,.mov,.webm,.avi,.mkv"
          :auto-upload="false"
          :show-file-list="false"
          :on-change="onFilesChanged"
        >
          <div class="upload-title">拖拽文件到此处，或点击选择</div>
          <div class="upload-hint">
            支持 PDF、Word、Markdown、文本、图片和视频。提交后可前往“处理任务”查看进度。
          </div>
        </el-upload>
        <div v-if="uploadFiles.length" class="file-list">
          <div v-for="file in uploadFiles" :key="file.uid" class="file-row">
            <span class="file-name">{{ file.name }}</span>
            <el-button link :disabled="importing" @click="removeFile(file)">移除</el-button>
          </div>
        </div>
        <el-button
          class="submit"
          type="primary"
          :loading="importing"
          :disabled="!uploadFiles.length"
          @click="submitFiles"
        >
          开始入库
        </el-button>
      </el-tab-pane>
      <el-tab-pane label="链接导入" name="location">
        <FilterField label="文档地址" width="100%">
          <el-input
            v-model="importLocation"
            clearable
            placeholder="填写在线文档链接或可访问的文件地址"
            @keyup.enter="submitLocation"
          />
        </FilterField>
        <el-button
          class="submit"
          type="primary"
          :loading="importing"
          :disabled="!importLocation.trim()"
          @click="submitLocation"
        >
          开始导入
        </el-button>
      </el-tab-pane>
    </el-tabs>

    <div v-if="importItems.length" class="progress-list" aria-live="polite">
      <div v-for="item in importItems" :key="item.name" class="progress-row">
        <span class="progress-state" :class="item.state" aria-hidden="true" />
        <div class="progress-main">
          <b>{{ item.name }}</b>
          <span>{{ item.message }}</span>
        </div>
      </div>
    </div>
  </el-dialog>
</template>

<style scoped>
.metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--s4);
  margin-bottom: var(--s5);
}
.task-entry {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.task-drawer__hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s4);
  margin-bottom: var(--s4);
}
.task-drawer__summary {
  display: flex;
  align-items: flex-start;
  gap: var(--s3);
  min-width: 0;
  margin-right: auto;
}
.task-drawer__summary p {
  margin: 0;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.65;
}
.task-drawer :deep(.tc) {
  box-shadow: none;
}
.task-name {
  display: block;
  overflow: hidden;
  color: var(--t1);
  font-size: 13.5px;
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-error {
  color: var(--red);
}
.doc-link {
  max-width: 100%;
  padding: 0;
  overflow: hidden;
  border: 0;
  background: none;
  color: var(--t1);
  font: inherit;
  font-size: 13.5px;
  font-weight: 600;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}
.doc-link:hover {
  color: var(--pri-ink);
}
.doc-link:focus-visible {
  outline: 2px solid var(--pri);
  outline-offset: 2px;
}
.cell-sub {
  margin-top: 3px;
  overflow: hidden;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.drawer-state {
  padding: var(--s5);
  color: var(--t3);
  text-align: center;
}
.detail-hd,
.section-hd {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s4);
}
.detail-hd h2 {
  margin: 0;
  font-size: 20px;
}
.meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1px;
  margin: var(--s5) 0;
  overflow: hidden;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--bd-soft);
}
.meta div {
  padding: 12px 14px;
  background: var(--panel);
}
.meta dt {
  color: var(--t3);
  font-size: 12px;
}
.meta dd {
  margin: 4px 0 0;
  color: var(--t1);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.summary {
  padding: var(--s4);
  margin-bottom: var(--s5);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
.summary h3,
.chunks h3 {
  margin: 0 0 8px;
  font-size: 14px;
}
.summary p {
  margin: 0;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.75;
}
.section-hd {
  align-items: center;
  margin-bottom: var(--s3);
}
.section-hd span {
  color: var(--t3);
  font-size: 12px;
}
.chunk-title {
  display: flex;
  align-items: center;
  gap: var(--s3);
  min-width: 0;
}
.chunk-title span {
  overflow: hidden;
  color: var(--t3);
  font-size: 11.5px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chunk-body {
  max-height: 420px;
  margin: 0;
  padding: var(--s4);
  overflow: auto;
  border-radius: var(--r-md);
  background: var(--panel-sunken);
  color: var(--t1);
  font: 13px/1.75 var(--sans);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.upload-title {
  color: var(--t1);
  font-size: 14px;
  font-weight: 600;
}
.knowledge-upload {
  width: 100%;
}
.knowledge-upload :deep(.el-upload) {
  width: 100%;
}
.knowledge-upload :deep(.el-upload-dragger) {
  width: 100%;
  padding: var(--s6) var(--s5);
  background: var(--panel-soft);
  border: 1px dashed var(--bd-strong);
  border-radius: var(--r-md);
  transition: border-color var(--dur) var(--ease), background-color var(--dur) var(--ease);
}
.knowledge-upload :deep(.el-upload-dragger:hover) {
  background: var(--pri-soft);
  border-color: var(--pri-line);
}
.upload-hint {
  margin-top: 6px;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
}
.file-list,
.progress-list {
  display: flex;
  flex-direction: column;
  gap: var(--s2);
  margin-top: var(--s4);
}
.file-row,
.progress-row {
  display: flex;
  align-items: center;
  gap: var(--s3);
  padding: 9px 12px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
}
.file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.submit {
  margin-top: var(--s4);
}
.progress-state {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--dot-wait);
}
.progress-state.running {
  background: var(--dot-run);
}
.progress-state.success {
  background: var(--dot-ok);
}
.progress-state.error {
  background: var(--red);
}
.progress-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.progress-main b {
  overflow: hidden;
  font-size: 13px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.progress-main span {
  color: var(--t3);
  font-size: 12px;
}
@media (max-width: 900px) {
  .metrics {
    grid-template-columns: minmax(0, 1fr);
  }
  .task-entry,
  .task-drawer__hd {
    flex-wrap: wrap;
  }
  .meta {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
