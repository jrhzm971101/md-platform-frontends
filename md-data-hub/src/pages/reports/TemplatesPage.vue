<script setup lang="ts">
/*
 * 报表模板配置：维护「一份报表由哪些章节组成」。
 *
 * 模板只管章节构成，不管周期也不管发给谁 —— 周期和接收人在定时推送任务上配。
 * 拆开的原因：同一个模板会被多个任务复用（日报和周报都要「核心 KPI」），
 * 把周期揉进模板就得为每个周期各建一份模板。
 *
 * 内置模板不允许删除，只能改章节构成或复制成自定义模板 —— 内置模板被
 * 定时任务按 id 引用，删掉会让任务在下一次触发时找不到模板。
 */
import { computed, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import {
  createReportTemplate,
  deleteReportTemplate,
  duplicateReportTemplate,
  fetchReportSchedules,
  fetchReportTemplates,
  updateReportTemplate,
  type ReportTemplateInput,
} from '@/api/reports';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { formatRelative } from '@/lib/format';
import { REPORT_SECTIONS, sectionSummary } from '@/lib/reports';
import { usePerms } from '@/app/usePerms';
import type { ReportSectionKey, ReportTemplate } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import AppCard from '@/components/ui/AppCard.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import SectionPicker from '@/components/ui/SectionPicker.vue';

const router = useRouter();
const queryClient = useQueryClient();
const { can } = usePerms();
const editable = computed(() => can('report.config'));

const { data, isLoading } = useQuery({
  queryKey: queryKeys.reportTemplates(),
  queryFn: fetchReportTemplates,
});
const schedulesQuery = useQuery({
  queryKey: computed(() => queryKeys.reportSchedules()),
  queryFn: () => fetchReportSchedules(scope.value.project),
});

const list = computed(() => data.value ?? []);

/** 模板被哪些推送任务引用 —— 删除前必须让用户看到这个，否则会删掉正在跑日报的模板。 */
const usedBy = (name: string) =>
  (schedulesQuery.data.value ?? []).filter((item) => item.templateName === name);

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

/* ---------------- 编辑弹窗 ---------------- */
const dialogOpen = ref(false);
const editing = ref<ReportTemplate | null>(null);

const form = reactive<ReportTemplateInput>({
  name: '',
  category: '经营',
  desc: '',
  sections: [],
  owner: '',
});

const CATEGORIES = ['经营', '风控', '运营', '模型', '增长', '专项'];

function openCreate() {
  editing.value = null;
  Object.assign(form, {
    name: '',
    category: '经营',
    desc: '',
    // 新模板默认带上通用三节：绝大多数报表都要这三块，省一步点击
    sections: ['summary', 'core_kpi', 'alert_digest'] as ReportSectionKey[],
    owner: 'admin',
  });
  dialogOpen.value = true;
}

function openEdit(template: ReportTemplate) {
  editing.value = template;
  Object.assign(form, {
    name: template.name,
    category: template.category,
    desc: template.desc,
    sections: [...template.sections],
    owner: template.owner,
  });
  dialogOpen.value = true;
}

const saveMutation = useMutation({
  mutationFn: () =>
    editing.value
      ? updateReportTemplate(editing.value.id, { ...form, sections: [...form.sections] })
      : createReportTemplate({ ...form, sections: [...form.sections] }),
  onSuccess: (template) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.reportTemplates() });
    ElMessage.success(`模板「${template.name}」已保存`);
    dialogOpen.value = false;
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

function save() {
  if (!form.name.trim()) {
    ElMessage.warning('请填写模板名称');
    return;
  }
  if (form.sections.length === 0) {
    ElMessage.warning('至少选择一个章节');
    return;
  }
  saveMutation.mutate();
}

/* ---------------- 复制 / 删除 ---------------- */
const copyMutation = useMutation({
  mutationFn: (id: number) => duplicateReportTemplate(id),
  onSuccess: (copy) => {
    queryClient.invalidateQueries({ queryKey: queryKeys.reportTemplates() });
    ElMessage.success(`已复制为「${copy.name}」，可以直接编辑副本`);
    openEdit(copy);
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

const removeMutation = useMutation({
  mutationFn: (id: number) => deleteReportTemplate(id),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.reportTemplates() });
    ElMessage.success('模板已删除');
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

async function remove(template: ReportTemplate) {
  const refs = usedBy(template.name);
  try {
    await ElMessageBox.confirm(
      refs.length
        ? `「${template.name}」正被 ${refs.length} 个定时推送任务引用，需要先改绑模板才能删除。`
        : '删除后不可恢复，已经生成的历史报表不受影响。',
      `删除模板「${template.name}」`,
      { confirmButtonText: '删除', cancelButtonText: '取消', type: 'warning' },
    );
    removeMutation.mutate(template.id);
  } catch {
    // 用户取消
  }
}

/** 章节数 / 总章节数，卡片右上角一眼看出这份报表有多长。 */
const sectionLabel = (template: ReportTemplate) =>
  `${template.sections.length} / ${REPORT_SECTIONS.length}`;
</script>

<template>
  <PageHeader
    title="报表模板配置"
    subtitle="模板决定一份报表包含哪些章节以及渲染顺序。周期与接收人在「定时推送报表」里配置。"
  >
    <template #actions>
      <el-button :disabled="!editable" type="primary" @click="openCreate">新建模板</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total: list.length, noun: '个模板' }">
    <template #chips>
      <FilterChips v-model="category" :items="categoryChips" />
    </template>

    <FilterField label="关键字" width="240px">
      <el-input v-model="keyword" clearable placeholder="模板名 / 说明 / 维护人" />
    </FilterField>

    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <div v-if="isLoading" class="loading">加载中…</div>

  <EmptyState
    v-else-if="visible.length === 0"
    title="没有符合条件的模板"
    hint="换个类别或关键字再看；也可以直接新建一个模板。"
  >
    <template #action>
      <el-button :disabled="!editable" type="primary" @click="openCreate">新建模板</el-button>
    </template>
  </EmptyState>

  <div v-else class="grid-cards">
    <AppCard
      v-for="item in visible"
      :key="item.id"
      :title="item.name"
      :description="item.desc"
    >
      <template #badge>
        <AppBadge variant="neutral">{{ item.category }}</AppBadge>
        <AppBadge v-if="item.builtin" variant="pri">内置</AppBadge>
        <AppBadge v-else variant="off">自定义</AppBadge>
      </template>

      <template #tags>
        <span class="tpl__count">章节 {{ sectionLabel(item) }}</span>
        <span class="secs-line">{{ sectionSummary(item.sections) }}</span>
      </template>

      <template #footer>
        <div class="ft">
          <span class="ft__meta">
            维护人 {{ item.owner }} · 更新于 {{ formatRelative(item.updatedAt) }}
          </span>
          <span v-if="usedBy(item.name).length" class="ft__ref">
            被 {{ usedBy(item.name).length }} 个推送任务引用
          </span>
          <span v-else class="ft__ref dim">未被引用</span>
        </div>
        <div class="ops">
          <el-button
            text
            type="primary"
            @click="router.push({ path: '/reports/quick', query: { template: item.id } })"
          >
            用此模板生成
          </el-button>
          <el-button text :disabled="!editable" @click="openEdit(item)">编辑章节</el-button>
          <el-button text :disabled="!editable" @click="copyMutation.mutate(item.id)">复制</el-button>
          <el-button
            text
            class="danger"
            :disabled="!editable || item.builtin"
            @click="remove(item)"
          >
            删除
          </el-button>
        </div>
      </template>

    </AppCard>

  </div>

  <div class="note mt2">
    章节顺序是固定的（执行摘要在最前、团队待办在最后）：先给结论、再给证据、最后给行动项。
    勾选只决定「包不包含」，不改变顺序。
  </div>

  <el-dialog
    v-model="dialogOpen"
    :title="editing ? `编辑模板「${editing.name}」` : '新建报表模板'"
    width="680px"
    top="6vh"
  >
    <div class="dlg">
      <div class="dlg__duo">
        <FilterField label="模板名称" width="100%">
          <el-input v-model="form.name" placeholder="例如：日度经营日报" />
        </FilterField>
        <FilterField label="类别" width="100%">
          <el-select v-model="form.category" allow-create filterable default-first-option>
            <el-option v-for="item in CATEGORIES" :key="item" :label="item" :value="item" />
          </el-select>
        </FilterField>
      </div>

      <FilterField label="模板说明" width="100%">
        <el-input
          v-model="form.desc"
          type="textarea"
          :rows="2"
          placeholder="一句话说清这份报表给谁看、解决什么问题"
        />
      </FilterField>

      <FilterField label="维护人" width="100%">
        <el-input v-model="form.owner" placeholder="账号或团队名" />
      </FilterField>

      <div class="dlg__sec">
        <div class="dlg__sec-hd">
          <span class="strong">包含章节</span>
          <span class="hint">已选 {{ form.sections.length }} / {{ REPORT_SECTIONS.length }}</span>
        </div>
        <SectionPicker v-model="form.sections" />
      </div>
    </div>

    <template #footer>
      <el-button @click="dialogOpen = false">取消</el-button>
      <el-button type="primary" :loading="saveMutation.isPending.value" @click="save">保存</el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
/*
 * AppCard 的页脚是横向 flex，这里要竖着放「元信息 + 操作」，得覆盖掉。
 * :deep 是必须的 —— .card__ft 属于子组件，不在本组件的 scoped 作用域里。
 */
:deep(.card__ft) {
  flex-direction: column;
  align-items: stretch;
  gap: var(--s2);
}
.tpl__count {
  padding: 0 6px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
  color: var(--t2);
  font-size: 12px;
  line-height: 17px;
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
.ft {
  display: flex;
  align-items: center;
  gap: var(--s3);
  flex-wrap: wrap;
  color: var(--t3);
  font-size: 12.5px;
}
.ft__ref {
  padding: 0 6px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
  line-height: 17px;
}
.ft__ref.dim {
  color: var(--t3);
}
.ops {
  display: flex;
  align-items: center;
  gap: var(--s1);
  flex-wrap: wrap;
  margin-top: var(--s1);
}
.ops .danger {
  color: var(--red);
}
.ops .danger.is-disabled {
  color: var(--t3);
}

.dlg {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
}
.dlg__duo {
  display: grid;
  grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr);
  gap: var(--s4);
}
.dlg__sec {
  padding-top: var(--s4);
  border-top: 1px solid var(--bd-soft);
}
.dlg__sec-hd {
  display: flex;
  align-items: baseline;
  gap: var(--s3);
  margin-bottom: var(--s3);
}

@media (max-width: 900px) {
  .dlg__duo {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
