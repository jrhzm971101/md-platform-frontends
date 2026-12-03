<script setup lang="ts">
/*
 * 路由级错误边界。
 *
 * 单页渲染异常不应该把整个控制台带白屏 —— 侧栏和顶栏还在，用户至少能切走。
 * 报错信息保留原始 message，方便直接贴到工单里。
 */
import { onErrorCaptured, ref, watch } from 'vue';
import { useRoute } from 'vue-router';

const route = useRoute();
const error = ref<Error | null>(null);

onErrorCaptured((err) => {
  error.value = err instanceof Error ? err : new Error(String(err));
  // 返回 false 阻止继续向上冒泡，否则会打到 window.onerror 让整页崩掉。
  return false;
});

// 切路由时清掉错误，否则用户修完问题点别的菜单还是看到同一张错误页。
watch(() => route.fullPath, () => (error.value = null));
</script>

<template>
  <div v-if="error" class="boundary">
    <h2>这个页面渲染失败了</h2>
    <p class="hint">其余页面仍然可用，可以直接切换左侧菜单。</p>
    <pre class="j">{{ error.message }}</pre>
    <el-button class="mt" @click="error = null">重试</el-button>
  </div>
  <slot v-else />
</template>

<style scoped>
.boundary {
  padding: var(--s6);
  background: var(--panel);
  border: 1px solid var(--red-line);
  border-radius: var(--r-lg);
}
.boundary h2 {
  color: var(--red);
}
</style>
