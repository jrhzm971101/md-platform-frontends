<script setup lang="ts">
/* 状态点：只表达「正常 / 运行中 / 异常 / 等待」，不承担语义色。 */
import type { DotTone } from './types';

withDefaults(defineProps<{ tone: DotTone; pulse?: boolean }>(), { pulse: false });
</script>

<template>
  <i class="dot" :class="[tone, { pulse }]" />
</template>

<style scoped>
.dot {
  display: inline-block;
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--dot-wait);
}
.ok {
  background: var(--dot-ok);
}
.run {
  background: var(--dot-run);
}
.err {
  background: var(--dot-err);
}
.wait {
  background: var(--dot-wait);
}
/* 触发中的告警点会呼吸：列表里同时有 20 个红点时，
   静态红点很难一眼看出哪些「还在烧」。 */
.pulse {
  box-shadow: 0 0 0 0 currentColor;
  animation: pulse 1.8s var(--ease) infinite;
}
.err.pulse {
  color: var(--dot-err);
}
.run.pulse {
  color: var(--dot-run);
}
@keyframes pulse {
  0% {
    box-shadow: 0 0 0 0 currentColor;
  }
  70% {
    box-shadow: 0 0 0 5px transparent;
  }
  100% {
    box-shadow: 0 0 0 0 transparent;
  }
}
</style>
