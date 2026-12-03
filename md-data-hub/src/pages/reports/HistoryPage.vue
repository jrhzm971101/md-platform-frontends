<script setup lang="ts">
/*
 * 历史报表检索：查已生成的报表、看失败原因、下载或重新生成。
 *
 * 失败的行不藏起来而是留在列表里并标红：报表失败通常意味着上游数仓分区没就绪，
 * 用户需要「昨天那份为什么没出来」的答案，而不是一条查不到的记录。
 */
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import { fetchReportHistory, fetchReportTemplates, generateReport } from '@/api/reports';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatDateTime, formatRelative } from '@/lib/format';
import { REPORT_STATUS_TEXT } from '@/lib/reports';
import { usePerms } from '@/app/usePerms';
import type { ReportRecord } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import StatusDot from '@/components/ui/StatusDot.vue';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const { can } = usePerms();

const { data, isLoading } = useQuery({
  queryKey: computed(() => queryKeys.reportHistory()),
  queryFn: () => fetchReportHistory(scope.value.project),
});
const templatesQuery = useQuery({
  queryKey: queryKeys.reportTemplates(),
  queryFn: fetchReportTemplates,
});

const list = computed(() => data.value ?? []);

const STATUS_TONE: Record<ReportRecord['status'], 'ok' | 'err' | 'run'> = {
  success: 'ok',
  failed: 'err',
  running: 'run',
};

/*
 * el-table 的插槽 row 是 any，模板里 STATUS_TONE[row.status] 会命中 TS7053
 * （用 any 下标 Record 是隐式 any）。收口成有类型的取值函数。
 */
const statusTone = (row: ReportRecord) => STATUS_TONE[row.status];
const statusText = (row: ReportRecord) => REPORT_STATUS_TEXT[row.status];

/* ---------------- 筛选 ---------------- */
const status = ref<'all' | ReportRecord['status']>('all');
const format = ref<'all' | ReportRecord['format']>('all');
const keyword = ref('');
const range = ref<[string, string] | null>(null);

// 从「定时推送报表」点「记录」跳过来时带 kw，直接定位到该模板的推送记录
watch(
  () => route.query.kw,
  (value) => {
    if (typeof value === 'string' && value) keyword.value = value;
  },
  { immediate: true },
);

const statusChips = computed(() => [
  { key: 'all', label: '全部', count: list.value.length },
  { key: 'success', label: '已完成', count: list.value.filter((item) => item.status === 'success').length },
  { key: 'running', label: '生成中', count: list.value.filter((item) => item.status === 'running').length },
  { key: 'failed', label: '失败', count: list.value.filter((item) => item.status === 'failed').length },
]);

/**
 * 生成时间按本地日期比较。
 * generatedAt 是 ISO(UTC)，直接 slice(0,10) 得到的是 UTC 日期 ——
 * 在东八区会把当天早上 8 点前生成的记录算成前一天，日期筛选就会漏数据。
 */
function localDay(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return list.value.filter((item) => {
    if (status.value !== 'all' && item.status !== status.value) return false;
    if (format.value !== 'all' && item.format !== format.value) return false;
    const day = localDay(item.generatedAt);
    if (range.value && day < range.value[0]) return false;
    if (range.value && day > range.value[1]) return false;
    if (!text) return true;
    return `${item.title} ${item.templateName} ${item.operator} #${item.id}`
      .toLowerCase()
      .includes(text);
  });
});

const isFiltered = computed(() =>
  Boolean(keyword.value || status.value !== 'all' || format.value !== 'all' || range.value),
);

function reset() {
  status.value = 'all';
  format.value = 'all';
  keyword.value = '';
  range.value = null;
}

/* ---------------- 操作 ---------------- */
/** 下载：当前只在前端给出反馈，真实下载链接由后端在列表接口里一并返回。 */
function download(record: ReportRecord) {
  if (record.status === 'running') {
    ElMessage.warning('报表还在生成中，完成后才能下载');
    return;
  }
  if (record.status === 'failed') {
    ElMessage.error('报表生成失败，没有可下载的文件');
    return;
  }
  ElMessage.success(`已开始下载 ${record.title}.${record.format.toLowerCase()}`);
}

/**
 * 重新生成：用原记录的标题与区间，章节取原模板的定义。
 * 找不到原模板时退回「通用四节」，总比让用户重头配一遍强。
 */
const regenerateMutation = useMutation({
  mutationFn: (record: ReportRecord) => {
    const [start, end] = record.range.split(' ~ ');
    const template = (templatesQuery.data.value ?? []).find((item) => item.name === record.templateName);
    return generateReport({
      title: `${record.title}（重新生成）`,
      project: scope.value.project,
      range: [start, end],
      sections: template?.sections ?? ['summary', 'core_kpi', 'alert_digest', 'team_actions'],
      format: record.format,
      push: false,
      channels: [],
      receivers: [],
    });
  },
  onSuccess: (record) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.reportHistory() });
    ElMessage.success(`已重新提交 #${record.id}，完成后可在本页下载`);
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

const regeneratingId = ref<number | null>(null);
watch(regenerateMutation.isPending, (pending) => {
  if (!pending) regeneratingId.value = null;
});

function regenerate(record: ReportRecord) {
  regeneratingId.value = record.id;
  regenerateMutation.mutate(record);
}

const FORMATS: Array<{ value: 'all' | ReportRecord['format']; label: string }> = [
  { value: 'all', label: '全部格式' },
  { value: 'PDF', label: 'PDF' },
  { value: 'XLSX', label: 'XLSX' },
  { value: 'HTML', label: 'HTML' },
];
</script>

<template>
  <PageHeader
    title="历史报表检索"
    subtitle="已生成的报表都在这里，含失败记录与失败原因。报表文件默认保留 90 天。"
  >
    <template #actions>
      <el-button type="primary" @click="router.push('/reports/quick')">生成新报表</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total: list.length, noun: '份报表' }">
    <template #chips>
      <FilterChips v-model="status" :items="statusChips" />
    </template>

    <FilterField label="关键字" width="230px">
      <el-input v-model="keyword" clearable placeholder="标题 / 模板 / 操作人" />
    </FilterField>
    <FilterField label="导出格式" width="130px">
      <el-select v-model="format">
        <el-option v-for="item in FORMATS" :key="item.value" :label="item.label" :value="item.value" />
      </el-select>
    </FilterField>
    <FilterField label="生成日期" width="250px">
      <el-date-picker
        v-model="range"
        type="daterange"
        value-format="YYYY-MM-DD"
        range-separator="至"
        start-placeholder="开始日期"
        end-placeholder="结束日期"
      />
    </FilterField>

    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <TableCard title="报表记录" :count="visible.length" :loading="isLoading">
    <EmptyState
      v-if="visible.length === 0"
      inset
      title="没有符合条件的报表"
      hint="换个状态或清空日期再看；这个项目可能还没有生成过报表。"
    >
      <template #action>
        <el-button @click="router.push('/reports/quick')">去生成第一份</el-button>
      </template>
    </EmptyState>

    <el-table v-else :data="visible">
      <el-table-column label="ID" width="72" align="right">
        <template #default="{ row }"><span class="mono">#{{ row.id }}</span></template>
      </el-table-column>

      <el-table-column label="报表标题" min-width="240">
        <template #default="{ row }">
          <div class="strong ellip">{{ row.title }}</div>
          <div class="cell-sub">模板：{{ row.templateName }}</div>
        </template>
      </el-table-column>

      <el-table-column label="数据区间" width="206">
        <template #default="{ row }"><span class="mono">{{ row.range }}</span></template>
      </el-table-column>

      <el-table-column label="生成时间" width="148">
        <template #default="{ row }">
          <div>{{ formatRelative(row.generatedAt) }}</div>
          <div class="cell-sub">{{ formatDateTime(row.generatedAt) }}</div>
        </template>
      </el-table-column>

      <el-table-column label="操作人" width="132">
        <template #default="{ row }"><span class="mono nowrap">{{ row.operator }}</span></template>
      </el-table-column>

      <el-table-column label="格式" width="92">
        <template #default="{ row }"><span class="tag-chip">{{ row.format }}</span></template>
      </el-table-column>

      <el-table-column label="大小" width="78" align="right">
        <template #default="{ row }"><span class="mono">{{ row.size }}</span></template>
      </el-table-column>

      <el-table-column label="状态" min-width="190">
        <template #default="{ row }">
          <div class="row inline">
            <StatusDot :tone="statusTone(row)" :pulse="row.status === 'running'" />
            {{ statusText(row) }}
          </div>
          <div v-if="row.failReason" class="fail">{{ row.failReason }}</div>
        </template>
      </el-table-column>

      <el-table-column label="操作" width="152" fixed="right">
        <template #default="{ row }">
          <div class="ops">
            <el-button text :disabled="row.status !== 'success'" @click="download(row)">下载</el-button>
            <el-button
              text
              :loading="regeneratingId === row.id"
              :disabled="!can('report.generate') || row.status === 'running'"
              @click="regenerate(row)"
            >
              重新生成
            </el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      失败记录会保留失败原因，多数是上游分区未就绪；「重新生成」会沿用原模板与区间重跑一次。
    </template>
  </TableCard>
</template>

<style scoped>
.cell-sub {
  margin-top: 3px;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
}
/* 账号名是 risk_modeler 这种长标识，列宽不够时会折成两行 */
.nowrap {
  display: inline-block;
  white-space: nowrap;
}
.ellip {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 失败原因可能是一整句，给两行并在超出时裁掉，不撑高整行 */
.fail {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  margin-top: 4px;
  color: var(--red);
  font-size: 12px;
  line-height: 1.5;
}
.ops {
  display: flex;
  align-items: center;
  gap: 2px;
}
</style>
