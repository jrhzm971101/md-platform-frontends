<script setup lang="ts">
/*
 * 门户品牌标记：紫色圆角方块 + 2x2 平台格。
 * 与 md-data-hub 顶栏那个 .logo 同一套几何（32px 方块、圆角 8、主色底、白色图形），
 * 两个产品放在一起看才像一家人。尺寸由 size 控制，图形按比例缩放。
 *
 * tone 是给登录页左侧那块深紫品牌面板用的：
 * brand   = 紫底白图形（浅色背景上用）
 * inverse = 白底紫图形（深色背景上用，不然紫底叠紫块就糊在一起了）
 */
withDefaults(defineProps<{ size?: number; tone?: 'brand' | 'inverse' }>(), {
  size: 32,
  tone: 'brand',
});
</script>

<template>
  <span class="mark" :style="{ width: `${size}px`, height: `${size}px` }" aria-hidden="true">
    <svg :width="size" :height="size" viewBox="0 0 32 32" fill="none">
      <rect width="32" height="32" rx="8" :fill="tone === 'inverse' ? '#fff' : 'var(--pri)'" />
      <g :fill="tone === 'inverse' ? 'var(--pri)' : '#fff'">
        <rect x="8" y="8" width="6.6" height="6.6" rx="2" />
        <rect x="17.4" y="8" width="6.6" height="6.6" rx="2" opacity="0.72" />
        <rect x="8" y="17.4" width="6.6" height="6.6" rx="2" opacity="0.72" />
        <rect x="17.4" y="17.4" width="6.6" height="6.6" rx="2" />
      </g>
    </svg>
  </span>
</template>

<style scoped>
.mark {
  display: inline-grid;
  place-items: center;
  flex: 0 0 auto;
  line-height: 0;
}
</style>
