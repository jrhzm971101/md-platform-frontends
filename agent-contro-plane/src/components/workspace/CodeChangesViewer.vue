<script setup lang="ts">
/**
 * 代码改动对照查看器：左侧仓库/文件树，右侧修改前后双栏 diff。
 * 对话页抽屉与工作区「改动记录」Tab 共用。
 */
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { DocumentCopy, Download } from '@element-plus/icons-vue';
import {
  getWorkspaceCodeChanges,
  getWorkspaceCodeFileDiff,
} from '@/api/controlplane';
import type { CodeChangeFile, CodeChangeRepo } from '@/api/controlplane/types';
import { messageOf } from '@/features/controlplane/feedback';
import CodeDiffView from '@/components/workspace/CodeDiffView.vue';
import EmptyState from '@/components/ui/EmptyState.vue';

const props = defineProps<{
  agentName: string;
  userId: string;
  sessionId: string;
  runId?: string;
  compact?: boolean;
}>();

const diffMode = ref<'split' | 'inline'>('split');
const ignoreWhitespace = ref(false);
const selectedRepo = ref('');
const selectedPath = ref('');
const collapsedRepos = ref<Set<string>>(new Set());
const copyState = ref<'idle' | 'ok' | 'err'>('idle');

const changesKey = computed(() => [
  'workspace-code-changes',
  props.agentName,
  props.userId,
  props.sessionId,
  props.runId ?? '',
] as const);

const {
  data: changes,
  isLoading,
  error,
} = useQuery({
  queryKey: changesKey,
  queryFn: () => getWorkspaceCodeChanges(
    props.agentName,
    props.userId,
    props.sessionId,
    props.runId,
  ),
  enabled: () => Boolean(props.agentName && props.userId && props.sessionId),
});

const repos = computed<CodeChangeRepo[]>(() => changes.value?.repos ?? []);
const totalFiles = computed(() => repos.value.reduce((sum, repo) => sum + repo.files.length, 0));
const totalAdditions = computed(() => repos.value.reduce(
  (sum, repo) => sum + repo.files.reduce((inner, file) => inner + file.additions, 0), 0));
const totalDeletions = computed(() => repos.value.reduce(
  (sum, repo) => sum + repo.files.reduce((inner, file) => inner + file.deletions, 0), 0));

const selectedFile = computed<CodeChangeFile | null>(() => {
  const repo = repos.value.find((item) => item.path === selectedRepo.value);
  return repo?.files.find((file) => file.path === selectedPath.value) ?? null;
});

watch(repos, (list) => {
  const current = list.find((repo) => repo.path === selectedRepo.value);
  if (current?.files.some((file) => file.path === selectedPath.value)) return;
  const firstRepo = list.find((repo) => repo.files.length > 0) ?? list[0];
  if (!firstRepo) {
    selectedRepo.value = '';
    selectedPath.value = '';
    return;
  }
  selectedRepo.value = firstRepo.path;
  selectedPath.value = firstRepo.files[0]?.path ?? '';
}, { immediate: true });

watch(() => [props.runId, props.sessionId, props.agentName], () => {
  selectedRepo.value = '';
  selectedPath.value = '';
});

const diffKey = computed(() => [
  'workspace-code-file-diff',
  props.agentName,
  props.userId,
  props.sessionId,
  props.runId ?? '',
  selectedRepo.value,
  selectedPath.value,
] as const);

const {
  data: diff,
  isLoading: diffLoading,
  error: diffError,
} = useQuery({
  queryKey: diffKey,
  queryFn: () => getWorkspaceCodeFileDiff(
    props.agentName,
    props.userId,
    props.sessionId,
    props.runId ?? changes.value?.runId ?? undefined,
    selectedRepo.value,
    selectedPath.value,
  ),
  enabled: () => Boolean(selectedRepo.value && selectedPath.value),
});

const sourceLabel = computed(() => {
  switch (changes.value?.source) {
    case 'LIVE_SANDBOX':
      return '实时沙箱';
    case 'TOS_CACHE':
      return 'TOS 快照缓存';
    case 'EMPTY':
      return '暂无改动';
    default:
      return '—';
  }
});

function selectFile(repo: CodeChangeRepo, file: CodeChangeFile): void {
  selectedRepo.value = repo.path;
  selectedPath.value = file.path;
}

function toggleRepo(path: string): void {
  const next = new Set(collapsedRepos.value);
  if (next.has(path)) next.delete(path);
  else next.add(path);
  collapsedRepos.value = next;
}

function statusLetter(status: string): string {
  switch (status) {
    case 'added': return 'A';
    case 'deleted': return 'D';
    case 'renamed': return 'R';
    case 'copied': return 'C';
    case 'type_changed': return 'T';
    default: return 'M';
  }
}

function statusLabel(status: string): string {
  switch (status) {
    case 'added': return '新增';
    case 'deleted': return '删除';
    case 'renamed': return '重命名';
    case 'copied': return '复制';
    case 'type_changed': return '类型变更';
    default: return '修改';
  }
}

function shortSha(value: string): string {
  return value ? value.slice(0, 8) : '';
}

function fileName(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(slash + 1) : path;
}

function fileDir(path: string): string {
  const slash = path.lastIndexOf('/');
  return slash >= 0 ? path.slice(0, slash + 1) : '';
}

async function copyPatch(): Promise<void> {
  const patch = diff.value?.patch ?? '';
  if (!patch) return;
  try {
    await navigator.clipboard.writeText(patch);
    copyState.value = 'ok';
  } catch {
    copyState.value = 'err';
  }
  window.setTimeout(() => { copyState.value = 'idle'; }, 1600);
}

function downloadPatch(): void {
  const patch = diff.value?.patch ?? '';
  if (!patch) return;
  const blob = new Blob([patch], { type: 'text/x-diff;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${fileName(selectedPath.value || 'change')}.patch`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
</script>

<template>
  <div class="review" :class="{ 'review--compact': compact }">
    <div class="review__summary">
      <div class="review__totals">
        <strong>{{ repos.length }} 个仓库</strong>
        <span>{{ totalFiles }} 个文件</span>
        <span class="add">+{{ totalAdditions }}</span>
        <span class="del">-{{ totalDeletions }}</span>
      </div>
      <div class="review__meta">
        <span class="source-pill">{{ sourceLabel }}</span>
        <span v-if="changes?.runId" class="mono run-id" :title="changes.runId">
          {{ changes.runId }}
        </span>
      </div>
    </div>

    <EmptyState
      v-if="error"
      title="读不到代码改动"
      :hint="messageOf(error)"
    />
    <div v-else-if="isLoading && !changes" class="review__loading">正在读取本轮代码改动…</div>
    <EmptyState
      v-else-if="!repos.length || totalFiles === 0"
      title="本轮没有代码改动"
      :hint="changes?.message || 'Harness Agent 在 /workspace/code 下修改仓库后，这里会展示修改前后的代码对照。'"
    />
    <div v-else class="review__body">
      <aside class="files" aria-label="改动文件列表">
        <div v-if="changes?.truncated" class="files__warning">改动文件过多，列表已截断。</div>
        <section v-for="repo in repos" :key="repo.path" class="repo">
          <button type="button" class="repo__head" @click="toggleRepo(repo.path)">
            <span class="repo__caret">{{ collapsedRepos.has(repo.path) ? '▸' : '▾' }}</span>
            <span class="repo__name">{{ repo.name }}</span>
            <span class="repo__count">{{ repo.files.length }}</span>
            <span class="repo__flags">
              <span v-if="repo.pushed" class="flag flag--ok">已推送</span>
              <span v-else-if="repo.ahead > 0" class="flag flag--warn">领先 {{ repo.ahead }}</span>
              <span v-if="repo.dirty" class="flag flag--warn">未提交</span>
            </span>
          </button>
          <div v-if="!collapsedRepos.has(repo.path)" class="repo__body">
            <div class="repo__branch">
              <span class="mono">{{ repo.branch }}</span>
              <span class="sha mono" :title="`${repo.baseSha} → ${repo.headSha}`">
                {{ shortSha(repo.baseSha) }} → {{ shortSha(repo.headSha) }}
              </span>
            </div>
            <div v-if="repo.commits.length" class="repo__commits">
              <div
                v-for="commit in repo.commits.slice(0, 4)"
                :key="commit.sha"
                class="commit"
                :title="commit.message"
              >
                <span class="mono commit__sha">{{ commit.shortSha }}</span>
                <span class="commit__msg">{{ commit.message }}</span>
              </div>
              <div v-if="repo.commits.length > 4" class="commit commit--more">
                还有 {{ repo.commits.length - 4 }} 个提交
              </div>
            </div>
            <ul class="file-list">
              <li v-for="file in repo.files" :key="file.path">
                <button
                  type="button"
                  class="file"
                  :class="{ 'file--active': selectedRepo === repo.path && selectedPath === file.path }"
                  :title="file.path"
                  @click="selectFile(repo, file)"
                >
                  <span class="status" :class="`status--${file.status}`">
                    {{ statusLetter(file.status) }}
                  </span>
                  <span class="file__name">
                    {{ fileName(file.path) }}
                    <small v-if="fileDir(file.path)">{{ fileDir(file.path) }}</small>
                  </span>
                  <span class="file__stat">
                    <span v-if="file.binary" class="binary">BIN</span>
                    <template v-else>
                      <span v-if="file.additions" class="add">+{{ file.additions }}</span>
                      <span v-if="file.deletions" class="del">-{{ file.deletions }}</span>
                    </template>
                  </span>
                </button>
              </li>
            </ul>
          </div>
        </section>
      </aside>

      <section class="pane">
        <div class="pane__toolbar">
          <div v-if="selectedFile" class="pane__file">
            <span class="status" :class="`status--${selectedFile.status}`">
              {{ statusLetter(selectedFile.status) }}
            </span>
            <span class="pane__path" :title="selectedFile.path">
              <span class="pane__repo">{{ selectedRepo.split('/').pop() }}</span>
              / {{ selectedFile.path }}
            </span>
            <span class="pane__status">{{ statusLabel(selectedFile.status) }}</span>
            <span v-if="selectedFile.oldPath" class="pane__renamed">
              原路径 {{ selectedFile.oldPath }}
            </span>
          </div>
          <div class="pane__actions">
            <div class="segmented" role="group" aria-label="对照模式">
              <button
                type="button"
                :class="{ active: diffMode === 'split' }"
                @click="diffMode = 'split'"
              >
                并排
              </button>
              <button
                type="button"
                :class="{ active: diffMode === 'inline' }"
                @click="diffMode = 'inline'"
              >
                行内
              </button>
            </div>
            <label class="ws-toggle">
              <input v-model="ignoreWhitespace" type="checkbox" />
              忽略空白
            </label>
            <button
              type="button"
              class="icon-btn"
              :disabled="!diff?.patch"
              title="复制当前文件的 patch"
              @click="copyPatch"
            >
              <el-icon :size="14"><DocumentCopy /></el-icon>
              {{ copyState === 'ok' ? '已复制' : copyState === 'err' ? '复制失败' : '复制 patch' }}
            </button>
            <button
              type="button"
              class="icon-btn"
              :disabled="!diff?.patch"
              title="下载当前文件的 patch"
              @click="downloadPatch"
            >
              <el-icon :size="14"><Download /></el-icon>
              下载 patch
            </button>
          </div>
        </div>

        <div class="pane__content">
          <EmptyState
            v-if="diffError"
            title="读取文件对照失败"
            :hint="messageOf(diffError)"
          />
          <div v-else-if="diffLoading && !diff" class="review__loading">正在读取文件对照…</div>
          <EmptyState
            v-else-if="diff?.message"
            title="无法展示文件对照"
            :hint="diff.message"
          />
          <CodeDiffView
            v-else-if="diff"
            :diff="diff"
            :mode="diffMode"
            :ignore-whitespace="ignoreWhitespace"
          />
          <EmptyState
            v-else
            title="选择左侧文件查看修改前后对照"
            hint="绿色为新增，红色为删除；已提交、未提交和未跟踪文件的改动都会出现在这里。"
          />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.review {
  display: flex;
  flex-direction: column;
  gap: var(--s3);
  min-height: 0;
}
.review__summary {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s3);
  flex-wrap: wrap;
}
.review__totals {
  display: flex;
  align-items: baseline;
  gap: var(--s3);
  font-size: 13px;
  color: var(--t2);
}
.review__totals strong {
  font-size: 15px;
  color: var(--t1);
}
.review__meta {
  display: flex;
  align-items: center;
  gap: var(--s2);
  min-width: 0;
}
.source-pill {
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--pri-soft, color-mix(in srgb, var(--pri) 12%, transparent));
  color: var(--pri);
  font-size: 12px;
  white-space: nowrap;
}
.run-id {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--t3);
  font-size: 12px;
  max-width: 240px;
}
.add {
  color: #1a7f37;
}
.del {
  color: #cf222e;
}
.review__loading {
  padding: 32px;
  text-align: center;
  color: var(--t3);
  font-size: 13px;
}
.review__body {
  display: grid;
  grid-template-columns: 320px minmax(0, 1fr);
  gap: var(--s3);
  min-height: 420px;
  height: calc(100vh - 250px);
}
.review--compact .review__body {
  height: calc(100vh - 230px);
}
.files {
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
}
.files__warning {
  padding: 8px 12px;
  font-size: 12px;
  color: #8a5a00;
  background: #fff8e1;
  border-bottom: 1px solid var(--bd);
}
.repo + .repo {
  border-top: 1px solid var(--bd);
}
.repo__head {
  display: flex;
  align-items: center;
  gap: 6px;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  background: var(--bg);
  color: var(--t1);
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  text-align: left;
}
.repo__caret {
  color: var(--t3);
  width: 12px;
}
.repo__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.repo__count {
  padding: 0 6px;
  border-radius: 999px;
  background: var(--panel);
  color: var(--t2);
  font-size: 11px;
  font-weight: 500;
}
.repo__flags {
  margin-left: auto;
  display: inline-flex;
  gap: 4px;
}
.flag {
  padding: 1px 6px;
  border-radius: 999px;
  font-size: 10.5px;
  font-weight: 500;
  white-space: nowrap;
}
.flag--ok {
  color: #1a7f37;
  background: #e6ffec;
}
.flag--warn {
  color: #8a5a00;
  background: #fff8e1;
}
.repo__body {
  background: var(--panel);
}
.repo__branch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 5px 12px;
  color: var(--t3);
  font-size: 11px;
  border-bottom: 1px solid var(--bd);
}
.sha {
  white-space: nowrap;
}
.repo__commits {
  padding: 6px 10px;
  border-bottom: 1px solid var(--bd);
  background: color-mix(in srgb, var(--bg) 60%, var(--panel));
}
.commit {
  display: flex;
  gap: 6px;
  align-items: baseline;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--t2);
}
.commit__sha {
  color: var(--pri);
  flex: none;
}
.commit__msg {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.commit--more {
  color: var(--t3);
  padding-left: 52px;
}
.file-list {
  list-style: none;
  margin: 0;
  padding: 4px 0;
}
.file {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  padding: 5px 10px;
  border: 0;
  background: transparent;
  color: var(--t1);
  font-size: 12.5px;
  cursor: pointer;
  text-align: left;
}
.file:hover {
  background: color-mix(in srgb, var(--pri) 6%, transparent);
}
.file--active {
  background: color-mix(in srgb, var(--pri) 12%, transparent);
}
.status {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  flex: none;
  border-radius: 4px;
  font-family: var(--mono);
  font-size: 10.5px;
  font-weight: 700;
}
.status--modified {
  color: #9a6700;
  background: #fff8c5;
}
.status--added {
  color: #1a7f37;
  background: #dafbe1;
}
.status--deleted {
  color: #cf222e;
  background: #ffebe9;
}
.status--renamed,
.status--copied,
.status--type_changed {
  color: #0969da;
  background: #ddf4ff;
}
.file__name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file__name small {
  margin-left: 4px;
  color: var(--t3);
  font-size: 11px;
}
.file__stat {
  display: inline-flex;
  gap: 4px;
  flex: none;
  font-family: var(--mono);
  font-size: 11px;
}
.binary {
  color: var(--t3);
  font-size: 10px;
}
.pane {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
  overflow: hidden;
}
.pane__toolbar {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 12px;
  border-bottom: 1px solid var(--bd);
  background: var(--bg);
}
.pane__file {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  font-size: 12.5px;
}
.pane__path {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  color: var(--t1);
}
.pane__repo {
  color: var(--t2);
}
.pane__status {
  color: var(--t3);
  white-space: nowrap;
}
.pane__renamed {
  color: var(--t3);
  font-size: 11px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.pane__actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
}
.segmented {
  display: inline-flex;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  overflow: hidden;
}
.segmented button {
  border: 0;
  padding: 4px 10px;
  background: var(--panel);
  color: var(--t2);
  font-size: 12px;
  cursor: pointer;
}
.segmented button.active {
  background: var(--pri);
  color: #fff;
}
.ws-toggle {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  color: var(--t2);
  font-size: 12px;
  cursor: pointer;
  user-select: none;
}
.icon-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 8px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--t2);
  font-size: 12px;
  cursor: pointer;
}
.icon-btn:hover:not(:disabled) {
  color: var(--pri);
  border-color: var(--pri);
}
.icon-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}
.pane__content {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 10px;
}
.pane__content :deep(.diff) {
  border: 0;
}
.pane__content :deep(.diff__scroll) {
  max-height: none;
}

@media (max-width: 1100px) {
  .review__body {
    grid-template-columns: 260px minmax(0, 1fr);
  }
}
@media (max-width: 820px) {
  .review__body {
    grid-template-columns: 1fr;
    height: auto;
  }
  .files {
    max-height: 280px;
  }
  .pane {
    min-height: 420px;
  }
}
</style>
