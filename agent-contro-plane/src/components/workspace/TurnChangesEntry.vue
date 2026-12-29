<script setup lang="ts">
/**
 * 对话回答下方的「本轮改动」入口。只有本轮确实改了 /workspace/code 下的 git 仓库时才出现，
 * 点击后在右侧宽抽屉中查看 IDEA 风格的文件修改对照。
 */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { getWorkspaceCodeChanges } from '@/api/controlplane';
import CodeChangesViewer from '@/components/workspace/CodeChangesViewer.vue';

const props = defineProps<{
  agentName: string;
  userId: string;
  sessionId: string;
  runId: string;
  enabled: boolean;
}>();

const open = ref(false);
const supportedObserver = typeof IntersectionObserver !== 'undefined';
const nearViewport = ref(!supportedObserver);
const anchor = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

function stopObserving(): void {
  observer?.disconnect();
  observer = null;
}

onMounted(() => {
  if (nearViewport.value) return;
  observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      nearViewport.value = true;
      stopObserving();
    },
    { rootMargin: '720px 0px' },
  );
  if (anchor.value) observer.observe(anchor.value);
});

onBeforeUnmount(stopObserving);

const { data: changes } = useQuery({
  queryKey: computed(() => [
    'workspace-code-changes',
    props.agentName,
    props.userId,
    props.sessionId,
    props.runId,
  ] as const),
  queryFn: () => getWorkspaceCodeChanges(
    props.agentName,
    props.userId,
    props.sessionId,
    props.runId,
  ),
  enabled: () => props.enabled
    && nearViewport.value
    && Boolean(props.agentName && props.userId && props.sessionId && props.runId),
  retry: false,
});

const repos = computed(() => changes.value?.repos ?? []);
const totalFiles = computed(() => repos.value.reduce((sum, repo) => sum + repo.files.length, 0));
const additions = computed(() => repos.value.reduce(
  (sum, repo) => sum + repo.files.reduce((inner, file) => inner + file.additions, 0), 0));
const deletions = computed(() => repos.value.reduce(
  (sum, repo) => sum + repo.files.reduce((inner, file) => inner + file.deletions, 0), 0));
const visible = computed(() => Boolean(changes.value) && totalFiles.value > 0);
</script>

<template>
  <div ref="anchor" class="turn-changes-anchor">
    <template v-if="visible">
      <button type="button" class="turn-changes" @click="open = true">
        <span class="turn-changes__icon" aria-hidden="true">±</span>
        <span class="turn-changes__label">本轮改动</span>
        <span class="turn-changes__summary">
          {{ repos.length }} 个仓库 · {{ totalFiles }} 个文件
          <span class="add">+{{ additions }}</span>
          <span class="del">-{{ deletions }}</span>
        </span>
        <span class="turn-changes__action">查看对照 →</span>
      </button>

      <el-drawer
        v-model="open"
        size="82%"
        title="本轮代码改动对照"
        destroy-on-close
        class="turn-changes-drawer"
        append-to-body
      >
        <CodeChangesViewer
          :agent-name="agentName"
          :user-id="userId"
          :session-id="sessionId"
          :run-id="runId"
          compact
        />
      </el-drawer>
    </template>
  </div>
</template>

<style scoped>
.turn-changes-anchor {
  display: block;
}
.turn-changes {
  display: flex;
  align-items: center;
  gap: 8px;
  width: 100%;
  margin-top: 10px;
  padding: 8px 12px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: color-mix(in srgb, var(--bg) 70%, var(--panel));
  color: var(--t2);
  font-size: 12.5px;
  cursor: pointer;
  text-align: left;
  transition: border-color 0.15s ease, background 0.15s ease;
}
.turn-changes:hover {
  border-color: var(--pri);
  background: color-mix(in srgb, var(--pri) 5%, var(--panel));
}
.turn-changes__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  background: var(--pri-soft, color-mix(in srgb, var(--pri) 12%, transparent));
  color: var(--pri);
  font-family: var(--mono);
  font-weight: 700;
}
.turn-changes__label {
  font-weight: 600;
  color: var(--t1);
}
.turn-changes__summary {
  display: inline-flex;
  gap: 6px;
  align-items: baseline;
}
.turn-changes__action {
  margin-left: auto;
  color: var(--pri);
  white-space: nowrap;
}
.add {
  color: #1a7f37;
  font-family: var(--mono);
}
.del {
  color: #cf222e;
  font-family: var(--mono);
}
</style>
