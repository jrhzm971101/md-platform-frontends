<script setup lang="ts">
/*
 * 门户平台图标。
 *
 * 为什么手绘而不是引图标库：这三个图形是门户上最大的视觉元素，
 * 需要和 md-data-hub 的数据库图标同一套规格（24 视框、描边 1.6、圆头圆角），
 * 图标库里凑不出风格一致的三个。都是 currentColor，跟着卡片的强调色走。
 */
import type { PlatformDef } from '@/lib/platforms';

defineProps<{ code: PlatformDef['code'] }>();
</script>

<template>
  <svg
    width="24"
    height="24"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.6"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <!-- 数据平台：经典的三层数据库圆柱（与 DataHub 的品牌标记同源） -->
    <template v-if="code === 'data'">
      <ellipse cx="12" cy="6" rx="7" ry="2.6" />
      <path d="M5 6v12c0 1.44 3.13 2.6 7 2.6s7-1.16 7-2.6V6" />
      <path d="M5 12c0 1.44 3.13 2.6 7 2.6s7-1.16 7-2.6" />
    </template>

    <!-- Agent 平台：一大一小两颗星芒，表达"生成/智能"，比机器人头像耐看 -->
    <template v-else-if="code === 'agent'">
      <path d="M10.4 4.2 12 8.4l4.2 1.6-4.2 1.6-1.6 4.2-1.6-4.2L4.6 10l4.2-1.6z" />
      <path d="M17.6 14.6l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8z" />
    </template>

    <!-- 学习平台：展开的书本 + 对勾，表达练习与掌握 -->
    <template v-else-if="code === 'study'">
      <path d="M3.5 6.2c2.8-.7 5.6-.1 8.5 1.6 2.9-1.7 5.7-2.3 8.5-1.6v11.4c-2.8-.6-5.6 0-8.5 1.7-2.9-1.7-5.7-2.3-8.5-1.7V6.2Z" />
      <path d="M12 7.8v11.5" />
      <path d="m8.1 11.9 1.7 1.7 3.2-3.4" />
    </template>

    <!-- 管理平台：盾牌 + 对勾（账号/权限/审计都属于"守住边界"这件事） -->
    <template v-else>
      <path d="M12 3.2 19 6v6.1c0 4.2-2.9 7.5-7 8.7-4.1-1.2-7-4.5-7-8.7V6z" />
      <path d="m9 12.2 2.2 2.2 4-4.2" />
    </template>
  </svg>
</template>
