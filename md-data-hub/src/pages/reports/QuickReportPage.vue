<script setup lang="ts">
/*
 * 快速生成报表：选区间 + 勾章节 + 导出 / 推送。
 *
 * 章节用「一整行可点的标签」而不是 checkbox 组，是因为每个章节都需要一句口径说明
 * —— 用户要判断的是「这一节里是不是有我要的数字」，只给「资产质量」四个字
 * 没法判断。顺带把渲染顺序显示出来：章节顺序是固定的，不是勾选顺序。
 */
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage } from 'element-plus';
import { generateReport, fetchReportHistory, fetchReportSchedules, fetchReportTemplates, fetchSpecialTemplates } from '@/api/reports';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatDateTime, formatRelative } from '@/lib/format';
import { CHANNEL_TEXT, REPORT_SECTIONS, REPORT_STATUS_TEXT } from '@/lib/reports';
import { usePerms } from '@/app/usePerms';
import type { Channel, ReportRecord, ReportSectionKey } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import PaneCard from '@/components/ui/PaneCard.vue';
import FilterField from '@/components/ui/FilterField.vue';
import SectionPicker from '@/components/ui/SectionPicker.vue';
import StatusDot from '@/components/ui/StatusDot.vue';

const route = useRoute();
const router = useRouter();
const queryClient = useQueryClient();
const { accounts, can } = usePerms();

const templatesQuery = useQuery({ queryKey: queryKeys.reportTemplates(), queryFn: fetchReportTemplates });
const specialsQuery = useQuery({ queryKey: queryKeys.reportSpecials(), queryFn: fetchSpecialTemplates });
const schedulesQuery = useQuery({
  queryKey: computed(() => queryKeys.reportSchedules()),
  queryFn: () => fetchReportSchedules(scope.value.project),
});
const historyQuery = useQuery({
  queryKey: computed(() => queryKeys.reportHistory()),
  queryFn: () => fetchReportHistory(scope.value.project),
});

function isoDay(offset: number): string {
  const d = new Date(Date.now() + offset * 86_400_000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const form = reactive({
  title: '',
  range: [isoDay(-6), isoDay(0)] as [string, string],
  sections: ['summary', 'core_kpi', 'alert_digest'] as ReportSectionKey[],
  format: 'PDF' as ReportRecord['format'],
  push: false,
  channels: ['WECOM'] as Channel[],
  receivers: [] as string[],
});

/**
 * 深链预填：从「报表模板配置 / 专项报告模板」点「用此模板生成」跳过来时，
 * 用 query 里的 template / special 把章节和标题填好。
 *
 * 只应用一次（applied 标记）：两个 query 的 data 在切项目或窗口聚焦时都可能
 * 重新解析，无脑 watch 会把用户已经改过的章节冲掉。
 */
let appliedFromQuery = false;

watch(
  [() => templatesQuery.data.value, () => specialsQuery.data.value, () => route.query],
  ([templates, specials, query]) => {
    if (appliedFromQuery) return;
    const templateId = Number(query.template);
    const specialId = Number(query.special);
    if (templateId) {
      const hit = (templates ?? []).find((item) => item.id === templateId);
      if (!hit) return;
      form.sections = [...hit.sections];
      form.title = `${hit.name} · ${isoDay(0)}`;
      appliedFromQuery = true;
      return;
    }
    if (specialId) {
      const hit = (specials ?? []).find((item) => item.id === specialId);
      if (!hit) return;
      form.sections = [...hit.sections];
      form.title = `${hit.name} · ${isoDay(0)}`;
      appliedFromQuery = true;
    }
  },
  { immediate: true },
);


/** 接收人候选：历史推送任务的接收人 + 现有账号，去重后给下拉用。 */
const receiverOptions = computed(() => {
  const fromSchedules = (schedulesQuery.data.value ?? []).flatMap((item) => item.receivers);
  const logins = accounts.value.map((item) => item.login);
  return [...new Set([...fromSchedules, ...logins])].sort();
});

/* ---------------- 生成 ---------------- */
const created = ref<ReportRecord | null>(null);

const generateMutation = useMutation({
  mutationFn: () =>
    generateReport({
      title: form.title.trim(),
      project: scope.value.project,
      range: form.range,
      sections: form.sections,
      format: form.format,
      push: form.push,
      channels: form.channels,
      receivers: form.receivers,
    }),
  onSuccess: (record) => {
    created.value = record;
    queryClient.invalidateQueries({ queryKey: queryKeys.reportHistory() });
    ElMessage.success('报表已开始生成，完成后可在历史报表里下载');
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

function submit() {
  if (!form.title.trim()) {
    ElMessage.warning('请先填写报表标题');
    return;
  }
  if (!form.range[0] || !form.range[1]) {
    ElMessage.warning('请选择数据区间');
    return;
  }
  if (form.sections.length === 0) {
    ElMessage.warning('至少选择一个章节');
    return;
  }
  if (form.push && form.receivers.length === 0) {
    ElMessage.warning('已开启生成后推送，但还没选接收人');
    return;
  }
  generateMutation.mutate();
}

const recent = computed(() => (historyQuery.data.value ?? []).slice(0, 4));

const CHANNELS: Array<{ value: Channel; label: string }> = (['WECOM', 'EMAIL', 'INNER_MSG'] as Channel[]).map(
  (value) => ({ value, label: CHANNEL_TEXT[value] }),
);
</script>

<template>
  <PageHeader
    title="快速生成报表"
    subtitle="按数据区间生成经营报表。"
  >
    <template #actions>
      <el-button @click="router.push('/reports/history')">历史报表</el-button>
    </template>
  </PageHeader>

  <div class="split">
    <div class="stack">
      <PaneCard title="报表配置" right="必填项已标注">
        <div class="form">
          <FilterField label="报表标题" width="100%">
            <el-input v-model="form.title" placeholder="例如：MTN-Uganda 经营日报 · 2026-09-21" />
          </FilterField>

          <div class="form__duo">
            <FilterField label="数据区间" width="100%">
              <el-date-picker
                v-model="form.range"
                type="daterange"
                value-format="YYYY-MM-DD"
                range-separator="至"
                start-placeholder="开始日期"
                end-placeholder="结束日期"
              />
            </FilterField>
            <FilterField label="导出格式" width="100%">
              <el-radio-group v-model="form.format">
                <el-radio-button value="PDF">PDF</el-radio-button>
                <el-radio-button value="XLSX">XLSX</el-radio-button>
                <el-radio-button value="HTML">HTML</el-radio-button>
              </el-radio-group>
            </FilterField>
          </div>
        </div>
      </PaneCard>

      <PaneCard title="报表章节" :right="`已选 ${form.sections.length} / ${REPORT_SECTIONS.length}`">
        <SectionPicker v-model="form.sections" />
      </PaneCard>

      <PaneCard title="生成后推送" right="可选">
        <div class="push">
          <el-switch v-model="form.push" />
          <span class="muted">生成完成后立刻按下面的渠道推送给接收人；不开启则只在历史报表里留存。</span>
        </div>

        <div v-if="form.push" class="form form--push">
          <FilterField label="推送渠道" width="100%">
            <el-checkbox-group v-model="form.channels">
              <el-checkbox v-for="item in CHANNELS" :key="item.value" :value="item.value">
                {{ item.label }}
              </el-checkbox>
            </el-checkbox-group>
          </FilterField>
          <FilterField label="接收人 / 接收组" width="100%">
            <el-select
              v-model="form.receivers"
              multiple
              collapse-tags
              :max-collapse-tags="0"
              collapse-tags-tooltip
              filterable
              allow-create
              default-first-option
              placeholder="可选择已有账号，也可直接输入团队名回车新建"
            >
              <el-option v-for="item in receiverOptions" :key="item" :label="item" :value="item" />
            </el-select>
          </FilterField>
        </div>
      </PaneCard>

      <div class="submit">
        <el-button
          type="primary"
          :loading="generateMutation.isPending.value"
          :disabled="!can('report.generate')"
          @click="submit"
        >
          生成报表
        </el-button>
        <span class="hint">
          生成是异步的：提交后进入队列，可在「历史报表检索」里看进度并下载。
        </span>
      </div>

      <div v-if="created" class="note">
        已提交 <b>#{{ created.id }} {{ created.title }}</b>，当前状态
        <b>{{ REPORT_STATUS_TEXT[created.status] }}</b>。预计 {{ created.size }} 左右，
        完成后会出现在历史报表列表里。
      </div>
    </div>

    <div class="stack">
      <PaneCard title="章节渲染顺序" :right="`${form.sections.length} 节`">
        <ol v-if="form.sections.length" class="preview">
          <li v-for="key in form.sections" :key="key">
            {{ REPORT_SECTIONS.find((item) => item.key === key)?.label ?? key }}
          </li>
        </ol>
        <p v-else class="hint">还没有选章节。至少勾一节才能生成。</p>
      </PaneCard>

      <PaneCard title="最近生成" right="本项目">
        <ul v-if="recent.length" class="recent">
          <li v-for="item in recent" :key="item.id">
            <div class="row inline">
              <StatusDot
                :tone="item.status === 'success' ? 'ok' : item.status === 'failed' ? 'err' : 'run'"
                :pulse="item.status === 'running'"
              />
              <span class="truncate strong">{{ item.title }}</span>
            </div>
            <div class="cell-sub">
              {{ formatRelative(item.generatedAt) }} · {{ formatDateTime(item.generatedAt).slice(11) }} ·
              {{ item.format }} · {{ item.size }}
            </div>
          </li>
        </ul>
        <p v-else class="hint">本项目还没有生成记录。</p>
        <el-button text class="more" @click="router.push('/reports/history')">查看全部记录</el-button>
      </PaneCard>
    </div>
  </div>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
}
.form__duo {
  display: grid;
  grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr);
  gap: var(--s4);
}
.form--push {
  margin-top: var(--s4);
  padding-top: var(--s4);
  border-top: 1px solid var(--bd-soft);
}

.push {
  display: flex;
  align-items: center;
  gap: var(--s3);
  font-size: 13.5px;
  line-height: 1.6;
}

.submit {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex-wrap: wrap;
}

.preview {
  margin: 0;
  padding-left: 20px;
  color: var(--t2);
  font-size: 13.5px;
  line-height: 1.9;
}
.recent {
  margin: 0;
  padding: 0;
  list-style: none;
}
.more {
  margin-top: var(--s4);
}
.recent li + li {
  margin-top: var(--s3);
  padding-top: var(--s3);
  border-top: 1px solid var(--bd-soft);
}
.cell-sub {
  margin-top: 3px;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.5;
}
.truncate {
  min-width: 0;
}

@media (max-width: 900px) {
  .form__duo {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
