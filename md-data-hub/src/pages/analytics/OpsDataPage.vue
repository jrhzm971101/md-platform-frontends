<script setup lang="ts">
/*
 * 运营数据中心。
 *
 * 页面本身只声明 domain —— 标题、副标题、指标、走势、构成、结论
 * 全部由后端（mock 时为 dataset）驱动，运营侧口径调整不需要改前端。
 */
import AnalyticsView from '@/components/AnalyticsView.vue';
</script>

<template>
  <AnalyticsView domain="ops" />
</template>