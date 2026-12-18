<script setup lang="ts">
/*
 * 一条 assistant 回答的 Markdown 正文。
 *
 * 为什么单独做成组件：renderMarkdown 是对话页最重的一次计算（markdown-it 解析 +
 * highlight.js 切词）。它原先直接写在 ChatPage 的 v-html 里，而父组件在流式期间
 * 每收到一个 delta 都会重渲染 —— 于是**整段历史**的 Markdown 会被反复重新解析，
 * 历史越长越卡。
 *
 * 拆出来之后，text 没变的那些消息在父组件重渲染时会被 Vue 直接跳过；即使某次
 * 仍被求值，computed 也会按当前的 text 命中缓存，不会重复解析。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { renderMarkdown } from '@/features/chat/markdown';

const props = defineProps<{
  text: string;
  /** 生成中的那条挂光标（样式在 ChatPage 的 .bub__md--streaming）。 */
  streaming?: boolean;
  /** 远离视口的历史回答先显示轻量预览，接近视口后再解析 Markdown。 */
  defer?: boolean;
}>();

const supportedObserver = typeof IntersectionObserver !== 'undefined';
const ready = ref(!props.defer || !supportedObserver);
const mark = ref<HTMLElement | null>(null);
let observer: IntersectionObserver | null = null;

const html = computed(() =>
  ready.value && !props.streaming ? renderMarkdown(props.text) : '',
);
const preview = computed(() => {
  const text = props.text.slice(0, 600);
  return props.text.length > text.length ? `${text}…` : text;
});

function stopObserving(): void {
  observer?.disconnect();
  observer = null;
}

onMounted(() => {
  if (ready.value || !supportedObserver) return;
  observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      ready.value = true;
      stopObserving();
    },
    { rootMargin: '720px 0px' },
  );
  if (mark.value) observer.observe(mark.value);
});

watch(
  () => props.defer,
  (defer) => {
    if (!defer) ready.value = true;
  },
);

onBeforeUnmount(stopObserving);
</script>

<template>
  <div v-if="!ready" ref="mark" class="bub__md bub__md--deferred">{{ preview }}</div>
  <div
    v-else-if="streaming"
    ref="mark"
    class="bub__md bub__md--streaming bub__md--plain"
  >
    {{ text }}
  </div>
  <div v-else ref="mark" class="bub__md" v-html="html" />
</template>
