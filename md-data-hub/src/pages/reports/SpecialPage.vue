<script setup lang="ts">
/*
 * 专项报告模板：面向一次性专题（漏斗拆解、通道复盘、迁徙矩阵）的模板库。
 *
 * 与「报表模板配置」的差别是使用方式：常规模板被定时任务周期性地跑，
 * 专项模板是一次性的，用完就归档。所以这里按「被引用次数」排序 ——
 * 专项报告的复用率很低，最常用的那几个应该排在最前面。
 */
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useQuery } from '@tanstack/vue-query';
import { fetchSpecialTemplates } from '@/api/reports';
import { queryKeys } from '@/lib/queryKeys';
import { formatRelative } from '@/lib/format';
import { REPORT_SECTIONS, sectionSummary } from '@/lib/reports';
import type { SpecialReportTemplate } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import AppCard from '@/components/ui/AppCard.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import SectionPicker from '@/components/ui/SectionPicker.vue';

const router = useRouter();

const { data, isLoading } = useQuery({
  queryKey: queryKeys.reportSpecials(),
  queryFn: fetchSpecialTemplates,
});

const list = computed(() => data.value ?? []);

/* ---------------- 筛选 ---------------- */
const category = ref('all');
const keyword = ref('');

const categoryChips = computed(() => {
  const groups = [...new Set(list.value.map((item) => item.category))];
  return [
    { key: 'all', label: '全部类别', count: list.value.length },
    ...groups.map((item) => ({
      key: item,
      label: item,
      count: list.value.filter((template) => template.category === item).length,
    })),
  ];
});

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return list.value.filter((item) => {
    if (category.value !== 'all' && item.category !== category.value) return false;
    if (!text) return true;
    return `${item.name} ${item.desc} ${item.owner}`.toLowerCase().includes(text);
  });
});

const isFiltered = computed(() => Boolean(keyword.value || category.value !== 'all'));

function reset() {
  category.value = 'all';
  keyword.value = '';
}

/* ---------------- 结构预览 ---------------- */
const active = ref<SpecialReportTemplate | null>(null);

function preview(item: SpecialReportTemplate) {
  active.value = active.value?.id === item.id ? null : item;
}

function useTemplate(item: SpecialReportTemplate) {
  router.push({ path: '/reports/quick', query: { special: item.id } });
}
</script>

<template>
  <PageHeader
    title="专项报告模板"
    subtitle="面向一次性专题的报告结构。和定时推送的常规模板分开管理，避免专项结构污染周期性报表。"
  >
    <template #actions>
      <el-button @click="router.push('/reports/templates')">常规模板</el-button>
      <el-button type="primary" @click="router.push('/reports/quick')">直接生成报表</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total: list.length, noun: '个专项模板' }">
    <template #chips>
      <FilterChips v-model="category" :items="categoryChips" />
    </template>

    <FilterField label="关键字" width="260px">
      <el-input v-model="keyword" clearable placeholder="模板名 / 说明 / 维护人" />
    </FilterField>

    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
      <span class="hint sort">按被引用次数排序</span>
    </template>
  </FilterBar>

  <div v-if="isLoading" class="loading">加载中…</div>

  <EmptyState
    v-else-if="visible.length === 0"
    title="没有符合条件的专项模板"
    hint="换个类别或关键字再看；专项模板由数据团队在数仓侧维护。"
  >
    <template #action>
      <el-button @click="router.push('/reports/quick')">直接生成报表</el-button>
    </template>
  </EmptyState>

  <div v-else class="split">
    <div class="grid-cards">
      <AppCard
        v-for="item in visible"
        :key="item.id"
        :title="item.name"
        :description="item.desc"
        clickable
        @click="preview(item)"
      >
        <template #badge>
          <AppBadge variant="neutral">{{ item.category }}</AppBadge>
        </template>

        <template #tags>
          <span class="uses">被引用 {{ item.usageCount }} 次</span>
          <span class="secs-line">{{ sectionSummary(item.sections) }}</span>
        </template>

        <template #footer>
          <span class="ft__meta">维护人 {{ item.owner }} · 更新于 {{ formatRelative(item.updatedAt) }}</span>
          <div class="ops">
            <el-button text type="primary" @click.stop="useTemplate(item)">用此模板生成</el-button>
            <el-button text @click.stop="router.push({ path: '/reports/history', query: { kw: item.name } })">
              历史记录
            </el-button>
          </div>
        </template>
      </AppCard>
    </div>

    <div class="stack">
      <PaneCard
        v-if="active"
        :title="active.name"
        :right="`${active.sections.length} / ${REPORT_SECTIONS.length} 节`"
      >
        <SectionPicker :model-value="active.sections" readonly />
        <el-button class="mt" type="primary" @click="useTemplate(active)">用此模板生成</el-button>
      </PaneCard>

      <PaneCard v-else title="结构预览" right="点左侧卡片">
        <p class="hint">
          专项报告的结构是固定的：每个专项对应一组固定的分析章节，避免同类专项在
          不同人手里拆成不一致的口径。点左侧任意一张卡片可以看它的章节构成。
        </p>
      </PaneCard>

      <div class="note">
        专项模板是一次性的：生成后不进入定时推送，也不参与日报 / 周报的周期调度。
        需要重复出的话，请把它复制成常规模板并在「定时推送报表」里挂任务。
      </div>
    </div>
  </div>
</template>

<style scoped>
:deep(.card__ft) {
  flex-direction: column;
  align-items: stretch;
  gap: var(--s2);
}
.sort {
  padding-bottom: 2px;
}
.uses {
  padding: 0 6px;
  border: 1px solid var(--pri-line);
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  line-height: 17px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.secs-line {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  color: var(--t2);
  font-size: 13px;
  line-height: 1.7;
}
.ft__meta {
  color: var(--t3);
  font-size: 12.5px;
}
.ops {
  display: flex;
  align-items: center;
  gap: var(--s1);
  flex-wrap: wrap;
}
</style>
