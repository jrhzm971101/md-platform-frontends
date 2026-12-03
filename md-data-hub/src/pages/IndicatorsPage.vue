<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { ElMessage, ElMessageBox } from 'element-plus';
import { createIndicator, deleteIndicator, fetchIndicators, updateIndicator } from '@/api/indicators';
import { queryKeys } from '@/lib/queryKeys';
import { scope } from '@/lib/projectScope';
import { GRANULARITY_TEXT, TYPE_TEXT, formatMetricValue } from '@/lib/format';
import type { IndicatorSummary } from '@/api/types';
import PageHeader from '@/components/ui/PageHeader.vue';
import FilterBar from '@/components/ui/FilterBar.vue';
import FilterField from '@/components/ui/FilterField.vue';
import FilterChips from '@/components/ui/FilterChips.vue';
import TableCard from '@/components/ui/TableCard.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import StatusDot from '@/components/ui/StatusDot.vue';
import IndicatorDetailDrawer from '@/components/IndicatorDetailDrawer.vue';

const route = useRoute();
const queryClient = useQueryClient();

const { data, isLoading } = useQuery({
  queryKey: computed(() => queryKeys.indicators()),
  queryFn: () => fetchIndicators(scope.value.project),
});

const list = computed(() => data.value ?? []);

/*
 * el-table 的插槽 row 是 any，直接在模板里 TYPE_TEXT[row.type] 会命中 TS7053
 * （用 any 去下标一个 Record 是隐式 any）。收口成有类型的取值函数，
 * 模板里就只写 typeText(row)，不用满屏 as 断言。
 */
const typeText = (row: IndicatorSummary) => TYPE_TEXT[row.type];
const granularityText = (row: IndicatorSummary) => GRANULARITY_TEXT[row.granularity];

/* ---------------- 筛选 ---------------- */
const type = ref('all');
const keyword = ref('');
const owner = ref('');
const granularity = ref('');

/**
 * 支持从全局搜索带关键字进来（/indicators?kw=xxx）。
 * 用 watch 而不是初始化时读一次：用户可能已经在指标页，再从搜索面板跳一次同路径，
 * 只读初始化的话关键字不会更新。
 */
watch(
  () => route.query.kw,
  (value) => {
    if (typeof value === 'string' && value) keyword.value = value;
  },
  { immediate: true },
);

const ownerOptions = computed(() => [...new Set(list.value.map((item) => item.owner))].sort());

const typeChips = computed(() => [
  { key: 'all', label: '全部', count: list.value.length },
  { key: 'NUMERIC', label: '数值', count: list.value.filter((item) => item.type === 'NUMERIC').length },
  { key: 'STATE', label: '状态', count: list.value.filter((item) => item.type === 'STATE').length },
  { key: 'STATISTICAL', label: '统计', count: list.value.filter((item) => item.type === 'STATISTICAL').length },
]);

const visible = computed(() => {
  const text = keyword.value.trim().toLowerCase();
  return list.value.filter((item) => {
    if (type.value !== 'all' && item.type !== type.value) return false;
    if (owner.value && item.owner !== owner.value) return false;
    if (granularity.value && item.granularity !== granularity.value) return false;
    if (!text) return true;
    return `${item.name} ${item.desc} ${item.table} ${item.tags.join(' ')}`.toLowerCase().includes(text);
  });
});

const isFiltered = computed(
  () => Boolean(keyword.value || owner.value || granularity.value || type.value !== 'all'),
);

function reset() {
  type.value = 'all';
  keyword.value = '';
  owner.value = '';
  granularity.value = '';
}

/* ---------------- 详情抽屉 ---------------- */
const drawerOpen = ref(false);
const activeId = ref<number | null>(null);

function openDetail(row: IndicatorSummary) {
  activeId.value = row.id;
  drawerOpen.value = true;
}

function openEdit(id: number) {
  const row = list.value.find((item) => item.id === id);
  if (!row) return;
  form.id = row.id;
  form.name = row.name;
  form.desc = row.desc;
  form.type = row.type;
  form.granularity = row.granularity;
  form.table = row.table;
  form.sql = row.sql;
  form.unit = row.unit;
  form.owner = row.owner;
  form.tags = row.tags.join(', ');
  formOpen.value = true;
}

/* ---------------- 新增 / 编辑 ---------------- */
const formOpen = ref(false);
const form = reactive({
  id: 0,
  name: '',
  desc: '',
  type: 'NUMERIC' as IndicatorSummary['type'],
  granularity: 'DAILY' as IndicatorSummary['granularity'],
  table: '',
  sql: '',
  unit: '%',
  owner: '运营',
  tags: '',
});

function openCreate() {
  form.id = 0;
  form.name = '';
  form.desc = '';
  form.type = 'NUMERIC';
  form.granularity = 'DAILY';
  form.table = 'mfs_lending_api_v101_vw';
  // 口径 SQL 路径是必填：后端用它的文件名推导 metric_code，留空或只有目录会被拒绝。
  form.sql = '';
  form.unit = '%';
  form.owner = '运营';
  form.tags = '';
  formOpen.value = true;
}

const saveMutation = useMutation({
  mutationFn: () => {
    const payload = {
      name: form.name,
      desc: form.desc,
      type: form.type,
      granularity: form.granularity,
      project: scope.value.project,
      table: form.table,
      sql: form.sql,
      unit: form.unit,
      owner: form.owner,
      tags: form.tags
        .split(/[,，]/)
        .map((item) => item.trim())
        .filter(Boolean),
    };
    // form.id 有值就是编辑。以前这里无脑调 createIndicator，编辑会变成新增一条副本。
    return form.id ? updateIndicator(form.id, payload) : createIndicator(payload);
  },
  onSuccess: () => {
    // form.id 在关闭弹窗后仍是本次提交的那个：onSuccess 先于下一轮 openCreate 执行。
    const editing = form.id > 0;
    queryClient.invalidateQueries({ queryKey: queryKeys.indicators() });
    ElMessage.success(editing ? '指标已保存' : '指标已创建为草稿，审核通过后才会被规则引用');
    formOpen.value = false;
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

function submitForm() {
  if (!form.name.trim()) {
    ElMessage.warning('指标名称不能为空');
    return;
  }
  saveMutation.mutate();
}

const removeMutation = useMutation({
  mutationFn: (id: number) => deleteIndicator(id),
  onSuccess: () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.indicators() });
    ElMessage.success('指标已删除');
  },
  onError: (error: Error) => ElMessage.error(error.message),
});

async function remove(row: IndicatorSummary) {
  // 有规则引用的指标不能直接删：删掉会让规则评估器拿到空指针，
  // 前端先挡一道并告诉用户去改哪些规则。
  if (row.ruleCount > 0) {
    ElMessage.warning(`「${row.name}」被 ${row.ruleCount} 条告警规则引用，请先在规则管理里解除引用`);
    return;
  }
  try {
    await ElMessageBox.confirm(`确认删除指标「${row.name}」？该操作不可恢复。`, '删除指标', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    });
    removeMutation.mutate(row.id);
  } catch {
    // 用户取消
  }
}

function duplicate(row: IndicatorSummary) {
  openCreate();
  form.name = `${row.name}（副本）`;
  form.desc = row.desc;
  form.type = row.type;
  form.granularity = row.granularity;
  form.table = row.table;
  form.sql = row.sql;
  form.unit = row.unit;
  form.owner = row.owner;
  form.tags = row.tags.join(', ');
}
</script>

<template>
  <PageHeader
    title="指标字典库"
    subtitle="全平台指标的唯一口径来源。指标一旦被规则引用，改口径会直接影响告警判断，因此所有修改都按草稿流程走。"
  >
    <template #actions>
      <el-button @click="reset">重置筛选</el-button>
      <el-button type="primary" @click="openCreate">+ 新增指标</el-button>
    </template>
  </PageHeader>

  <FilterBar :result="{ count: visible.length, total: list.length, noun: '个指标' }">
    <template #chips>
      <FilterChips v-model="type" :items="typeChips" />
    </template>
    <FilterField label="关键字" width="240px">
      <el-input v-model="keyword" placeholder="指标名 / 宽表 / 标签" clearable />
    </FilterField>
    <FilterField label="负责团队">
      <el-select v-model="owner" placeholder="全部团队" clearable>
        <el-option v-for="item in ownerOptions" :key="item" :label="item" :value="item" />
      </el-select>
    </FilterField>
    <FilterField label="更新粒度" width="150px">
      <el-select v-model="granularity" placeholder="全部粒度" clearable>
        <el-option v-for="(text, value) in GRANULARITY_TEXT" :key="value" :label="text" :value="value" />
      </el-select>
    </FilterField>
    <template #actions>
      <el-button :disabled="!isFiltered" @click="reset">清空条件</el-button>
    </template>
  </FilterBar>

  <TableCard title="指标清单" :count="visible.length" :loading="isLoading">
    <template #actions>
      <span class="hint">点击行查看口径、血缘与近 7 天走势</span>
    </template>

    <EmptyState
      v-if="visible.length === 0"
      inset
      title="没有符合条件的指标"
      hint="当前的筛选条件没有命中任何指标，放宽类型或清空关键字再看。"
    >
      <template #action>
        <el-button @click="reset">重置筛选</el-button>
      </template>
    </EmptyState>

    <el-table v-else :data="visible" @row-click="openDetail">
      <el-table-column label="ID" width="62" align="right">
        <template #default="{ row }"><span class="mono">{{ row.id }}</span></template>
      </el-table-column>
      <el-table-column label="指标名称" min-width="230">
        <template #default="{ row }">
          <div class="strong">{{ row.name }}</div>
          <div class="cell-sub">{{ row.desc }}</div>
        </template>
      </el-table-column>
      <el-table-column label="类型" width="86">
        <template #default="{ row }">
          <AppBadge :variant="row.type === 'STATE' ? 'info' : row.type === 'STATISTICAL' ? 'neutral' : 'pri'">
            {{ typeText(row) }}
          </AppBadge>
        </template>
      </el-table-column>
      <el-table-column label="粒度" width="90">
        <template #default="{ row }"><span class="mono">{{ granularityText(row) }}</span></template>
      </el-table-column>
      <el-table-column label="项目" width="152">
        <template #default="{ row }"><span class="tag-chip">{{ row.project }}</span></template>
      </el-table-column>
      <el-table-column label="当前值" width="120" align="right">
        <template #default="{ row }">
          <span class="mono strong">{{ formatMetricValue(row.baseValue, row.unit) }}</span>
        </template>
      </el-table-column>
      <el-table-column label="宽表" min-width="190">
        <template #default="{ row }"><span class="mono muted">{{ row.table }}</span></template>
      </el-table-column>
      <el-table-column label="状态" width="116">
        <template #default="{ row }">
          <span class="row inline">
            <StatusDot :tone="row.status === 'ONLINE' ? 'ok' : 'wait'" />
            {{ row.status }}
          </span>
        </template>
      </el-table-column>
      <el-table-column label="关联告警" width="92" align="right">
        <template #default="{ row }">
          <span class="mono" :class="{ strong: row.ruleCount > 0 }">{{ row.ruleCount }}</span>
        </template>
      </el-table-column>
      <el-table-column label="操作" width="182" fixed="right">
        <template #default="{ row }">
          <div class="ops" @click.stop>
            <el-button text @click="openEdit(row.id)">编辑</el-button>
            <el-button text @click="duplicate(row)">复制</el-button>
            <el-button text class="danger" @click="remove(row)">删除</el-button>
          </div>
        </template>
      </el-table-column>
    </el-table>

    <template #footer>
      指标口径由数据团队维护；新增的指标默认是「草稿」，需审核发布后才能被告警规则引用。
    </template>
  </TableCard>

  <IndicatorDetailDrawer v-model="drawerOpen" :indicator-id="activeId" @edit="openEdit" />

  <el-dialog v-model="formOpen" :title="form.id ? '编辑指标' : '新增指标'" width="720px" align-center>
    <div class="frm">
      <div class="frm__grid">
        <FilterField label="指标名称" width="100%">
          <el-input v-model="form.name" placeholder="例如：新客opt-in注册成功率" />
        </FilterField>
        <FilterField label="负责团队" width="100%">
          <el-input v-model="form.owner" placeholder="运营 / 风控 / 研发 …" />
        </FilterField>
      </div>
      <FilterField label="业务口径说明" width="100%">
        <el-input v-model="form.desc" type="textarea" :rows="2" placeholder="写清分子分母，例如：注册成功数 / 发起注册数" />
      </FilterField>
      <div class="frm__grid3">
        <FilterField label="类型" width="100%">
          <el-select v-model="form.type">
            <el-option label="数值" value="NUMERIC" />
            <el-option label="状态" value="STATE" />
            <el-option label="统计" value="STATISTICAL" />
          </el-select>
        </FilterField>
        <FilterField label="更新粒度" width="100%">
          <el-select v-model="form.granularity">
            <el-option v-for="(text, value) in GRANULARITY_TEXT" :key="value" :label="text" :value="value" />
          </el-select>
        </FilterField>
        <FilterField label="单位" width="100%">
          <el-input v-model="form.unit" placeholder="% / 元 / 笔 / 留空" />
        </FilterField>
      </div>
      <div class="frm__grid">
        <FilterField label="宽表" width="100%">
          <el-input v-model="form.table" placeholder="mfs_lending_api_v101_vw" />
        </FilterField>
        <FilterField label="口径 SQL 路径" width="100%">
          <el-input v-model="form.sql" placeholder="etl/ug/reg_success_rate.sql" />
          <span v-if="form.id" class="hint">
            编辑只允许换目录：脚本名就是指标编码，改了服务端会拒绝
          </span>
        </FilterField>
      </div>
      <FilterField label="标签（逗号分隔）" width="100%">
        <el-input v-model="form.tags" placeholder="漏斗, 核心" />
      </FilterField>
    </div>
    <template #footer>
      <el-button @click="formOpen = false">取消</el-button>
      <el-button type="primary" :loading="saveMutation.isPending.value" @click="submitForm">
        {{ form.id ? '保存' : '创建草稿' }}
      </el-button>
    </template>
  </el-dialog>
</template>

<style scoped>
.cell-sub {
  margin-top: 2px;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.45;
  display: -webkit-box;
  -webkit-line-clamp: 1;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.ops {
  display: flex;
  align-items: center;
  gap: 2px;
}
.ops .danger {
  color: var(--red);
}
.frm__grid {
  display: grid;
  grid-template-columns: 1fr 200px;
  gap: var(--s3);
  margin-bottom: var(--s3);
}
.frm__grid3 {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: var(--s3);
  margin-bottom: var(--s3);
}
.frm > .ff {
  margin-bottom: var(--s3);
}
</style>
