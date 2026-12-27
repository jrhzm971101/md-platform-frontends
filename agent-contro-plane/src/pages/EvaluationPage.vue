<script setup lang="ts">
/*
 * 轻量质量评测页。
 *
 * 一个页面承载 Case 与 Run：Case 是稳定输入，Run 是一次执行。Agent 与 RAG
 * 共用同一套数据结构和结果视图，区别只落在 target 与检查规则上。
 */
import { computed, reactive, ref } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { ElMessage } from 'element-plus';
import { confirmDeleteAction, messageOf } from '@/features/controlplane/feedback';
import { confirmAction } from '@/features/controlplane/confirmation';
import {
  cancelEvaluationRun,
  compareEvaluationRuns,
  createEvaluationCase,
  createEvaluationRun,
  createEvaluationSuite,
  deleteEvaluationCase,
  deleteEvaluationSuite,
  getEvaluationRun,
  importEvaluationBundle,
  listEvaluationCases,
  listEvaluationRuns,
  listEvaluationSuites,
  runEvaluationSuite,
  updateEvaluationCase,
  updateEvaluationSuite,
  type EvaluationCase,
  type EvaluationCaseUpsert,
  type EvaluationCheck,
  type EvaluationComparison,
  type EvaluationDimension,
  type EvaluationSuite,
} from '@/api/evaluation';
import { listAgents, listModels, listWorkflows } from '@/api/controlplane';
import PageHeader from '@/components/ui/PageHeader.vue';
import MetricCard from '@/components/ui/MetricCard.vue';
import AppCard from '@/components/ui/AppCard.vue';
import AppBadge from '@/components/ui/AppBadge.vue';
import DataPager from '@/components/ui/DataPager.vue';
import EmptyState from '@/components/ui/EmptyState.vue';
import TagSummary from '@/components/ui/TagSummary.vue';
import type { BadgeVariant } from '@/components/ui/types';
import { formatDateTime, formatDuration, formatTokens } from '@/lib/format';
import { traceLink } from '@/lib/links';
import {
  CHECK_TYPES,
  CREATABLE_DIMENSIONS,
  combineDimensions,
  dimensionDefinition,
  parseLines,
  type CheckFieldDefinition,
  type EvaluationCheckType,
  type EvaluationTargetType,
  type ExpectedFieldDefinition,
} from '@/features/evaluation/schema';
import { buildEvaluationRunRequest } from '@/features/evaluation/runRequest';
import {
  bindingLabel,
  materializeEvaluationBundle,
  type EvaluationBundleFile,
} from '@/features/evaluation/importBundle';
import { parseEvaluationWorkbook } from '@/features/evaluation/importWorkbook';

const router = useRouter();
const queryClient = useQueryClient();

const dimensions = CREATABLE_DIMENSIONS.map((value) => {
  const definition = dimensionDefinition(value);
  return { value, label: definition.label, hint: definition.hint };
});

const activeTab = ref('cases');
const caseKeyword = ref('');
const caseDimension = ref('');
const casePage = ref(1);
const casePageSize = ref(20);
const runPage = ref(1);
const runPageSize = ref(20);
const suiteKeyword = ref('');
const suitePage = ref(1);
const suitePageSize = ref(20);

const caseQuery = useQuery({
  queryKey: computed(() => [
    'evaluation-cases',
    caseKeyword.value,
    caseDimension.value,
    casePage.value,
    casePageSize.value,
  ]),
  queryFn: () =>
    listEvaluationCases({
      keyword: caseKeyword.value,
      dimension: caseDimension.value,
      page: casePage.value,
      size: casePageSize.value,
    }),
});

const allCasesQuery = useQuery({
  queryKey: ['evaluation-cases-all'],
  queryFn: () => listEvaluationCases({ page: 1, size: 100 }),
});

const runsQuery = useQuery({
  queryKey: computed(() => ['evaluation-runs', runPage.value, runPageSize.value]),
  queryFn: () => listEvaluationRuns({ page: runPage.value, size: runPageSize.value }),
  refetchInterval: 4000,
});

const runOptionsQuery = useQuery({
  queryKey: ['evaluation-runs', 'options'],
  queryFn: () => listEvaluationRuns({ page: 1, size: 100 }),
  refetchInterval: 10000,
});

const suitesQuery = useQuery({
  queryKey: computed(() => ['evaluation-suites', suiteKeyword.value, suitePage.value, suitePageSize.value]),
  queryFn: () => listEvaluationSuites({
    keyword: suiteKeyword.value,
    page: suitePage.value,
    size: suitePageSize.value,
  }),
});

const allSuitesQuery = useQuery({
  queryKey: ['evaluation-suites-all'],
  queryFn: () => listEvaluationSuites({ page: 1, size: 100 }),
});

const agentsQuery = useQuery({
  queryKey: ['evaluation-agent-options'],
  queryFn: listAgents,
});

const modelsQuery = useQuery({
  queryKey: ['evaluation-model-options'],
  queryFn: listModels,
});

const workflowsQuery = useQuery({
  queryKey: ['evaluation-workflow-options'],
  queryFn: listWorkflows,
});

const cases = computed(() => caseQuery.data.value?.items ?? []);
const allCases = computed(() => allCasesQuery.data.value?.items ?? []);
const runs = computed(() => runsQuery.data.value?.items ?? []);
const suites = computed(() => suitesQuery.data.value?.items ?? []);
const allSuites = computed(() => allSuitesQuery.data.value?.items ?? []);
const runOptions = computed(() => runOptionsQuery.data.value?.items ?? []);
const completedRuns = computed(() =>
  runOptions.value.filter((item) => item.status === 'SUCCEEDED'),
);
const agents = computed(() => agentsQuery.data.value ?? []);
const models = computed(() => modelsQuery.data.value ?? []);
const workflows = computed(() =>
  (workflowsQuery.data.value ?? []).filter(
    (item) => item.status === 'PUBLISHED' && item.publishedVersion !== null,
  ),
);
const caseQueryError = computed(() =>
  caseQuery.error.value ? errorText(caseQuery.error.value) : '',
);
const runsQueryError = computed(() =>
  runsQuery.error.value ? errorText(runsQuery.error.value) : '',
);

function dimensionLabel(value: string): string {
  return dimensions.find((item) => item.value === value)?.label ?? value;
}

function statusTone(status: string): BadgeVariant {
  if (status === 'SUCCEEDED') return 'ok';
  if (status === 'FAILED') return 'err';
  if (status === 'RUNNING' || status === 'PENDING') return 'wait';
  return 'off';
}

function statusLabel(status: string): string {
  return (
    {
      PENDING: '等待中',
      RUNNING: '运行中',
      SUCCEEDED: '已完成',
      FAILED: '失败',
      CANCELLED: '已取消',
    }[status] ?? status
  );
}

function caseCheckSummary(row: EvaluationCase): string {
  const critical = row.checks.filter((check) => check.veto !== false).length;
  return `${row.checks.length} 条验收规则 · ${critical} 条关键条件`;
}

// ==================== Case 编辑 ====================

const caseDrawer = ref(false);
const editingCaseId = ref<string | null>(null);
interface CheckDraft {
  id: string;
  dimension: EvaluationDimension;
  type: EvaluationCheckType;
  label: string;
  veto: boolean;
  values: Record<string, unknown>;
}

const caseForm = reactive({
  caseKey: '',
  name: '',
  dimensions: ['TOOL'] as EvaluationDimension[],
  inputMessage: '',
  targetType: 'AGENT' as EvaluationTargetType,
  agentId: '',
  modelRef: '',
  workflowKey: '',
  limit: 8,
  waitForSubagents: true,
  subagentWaitMs: 300000,
  expectedValues: {} as Record<string, unknown>,
  checks: [] as CheckDraft[],
  tags: '',
  enabled: true,
});

const dimensionDef = computed(() => combineDimensions(caseForm.dimensions));
const harnessCheckTypes = new Set<EvaluationCheckType>([
  'SUBAGENT_REQUIRED',
  'SUBAGENT_FORBIDDEN',
  'SUBAGENT_SEQUENCE',
  'MAX_SUBAGENT_COUNT',
  'SUBAGENT_COMPLETED',
  'SUBAGENT_MODE_REQUIRED',
]);
const newCheckType = ref<EvaluationCheckType>('EXECUTION_SUCCESS');
const newCheckDimension = ref<EvaluationDimension>('TOOL');
const availableTargetTypes = computed(() => dimensionDef.value.targetTypes);
const targetTypeLabels: Record<EvaluationTargetType, string> = {
  AGENT: 'Agent',
  HARNESS_AGENT: 'Harness Agent',
  MODEL: 'Model',
  WORKFLOW: 'Workflow',
  RAG: 'RAG',
};
const ragMode = computed(() => dimensionDef.value.ragMode);
const needsAgent = computed(() =>
  caseForm.targetType === 'AGENT'
  || caseForm.targetType === 'HARNESS_AGENT'
  || caseForm.targetType === 'RAG' && ragMode.value === 'AGENT',
);
const needsModel = computed(() =>
  caseForm.targetType === 'MODEL'
  || caseForm.targetType === 'RAG' && ragMode.value === 'MODEL',
);
const needsWorkflow = computed(() => caseForm.targetType === 'WORKFLOW');
const needsLimit = computed(() => caseForm.targetType === 'RAG');
const isHarnessTarget = computed(() => caseForm.targetType === 'HARNESS_AGENT');
const availableAgents = computed(() => agents.value.filter((item) =>
  caseForm.targetType === 'RAG'
    ? true
    : isHarnessTarget.value
      ? item.agentType === 'HARNESS'
      : item.agentType !== 'HARNESS',
));
const visibleExpectedFields = computed(() => dimensionDef.value.expectedFields.filter(
  (field) => field.key !== 'expectedSubagents' || isHarnessTarget.value,
));

function draftId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `check-${Date.now()}-${Math.random()}`;
}

function initialFieldValue(field: CheckFieldDefinition): unknown {
  if (field.type === 'lines') {
    return Array.isArray(field.defaultValue)
      ? field.defaultValue.join('\n')
      : String(field.defaultValue ?? '');
  }
  if (field.type === 'boolean') {
    return Boolean(field.defaultValue ?? false);
  }
  if (field.type === 'number') {
    return Number(field.defaultValue ?? 0);
  }
  return String(field.defaultValue ?? '');
}

function createCheckDraft(
  type: EvaluationCheckType,
  dimension: EvaluationDimension,
  existing?: EvaluationCheck,
): CheckDraft {
  const definition = CHECK_TYPES[type];
  const values: Record<string, unknown> = {};
  for (const field of definition.fields) {
    const existingValue = existing?.config?.[field.key];
    if (field.type === 'lines' && Array.isArray(existingValue)) {
      values[field.key] = existingValue.join('\n');
    } else if (existingValue !== undefined && existingValue !== null) {
      if (field.type === 'number') {
        values[field.key] = Number(existingValue);
      } else if (field.type === 'boolean') {
        values[field.key] = Boolean(existingValue);
      } else {
        values[field.key] = String(existingValue);
      }
    } else {
      values[field.key] = initialFieldValue(field);
    }
  }
  return {
    id: draftId(),
    dimension: existing?.dimension ?? dimension,
    type,
    label: existing?.label || definition.label,
    veto: existing?.veto ?? true,
    values,
  };
}

function resetExpectedValues() {
  const values: Record<string, unknown> = {};
  for (const field of dimensionDef.value.expectedFields) {
    values[field.key] = field.defaultValue ?? '';
  }
  caseForm.expectedValues = values;
}

function resetChecks() {
  const seen = new Set<string>();
  caseForm.checks = [];
  for (const dimension of caseForm.dimensions) {
    const definition = dimensionDefinition(dimension);
    for (const type of definition.defaultCheckTypes) {
      if (seen.has(type)) continue;
      seen.add(type);
      caseForm.checks.push(createCheckDraft(type, dimension));
    }
  }
  newCheckDimension.value = caseForm.dimensions[0];
  newCheckType.value = checkDefinitionsForDimension(
    newCheckDimension.value,
  )[0]?.value ?? 'EXECUTION_SUCCESS';
}

function addCheck() {
  caseForm.checks.push(createCheckDraft(newCheckType.value, newCheckDimension.value));
}

function changeNewCheckDimension(dimension: EvaluationDimension) {
  newCheckDimension.value = dimension;
  newCheckType.value = checkDefinitionsForDimension(dimension)[0]?.value
    ?? 'EXECUTION_SUCCESS';
}

function removeCheck(index: number) {
  caseForm.checks.splice(index, 1);
}

function checkDefinition(type: EvaluationCheckType) {
  return CHECK_TYPES[type];
}

function setExpectedValue(key: string, value: unknown) {
  caseForm.expectedValues[key] = value;
}

function setCheckValue(draft: CheckDraft, key: string, value: unknown) {
  draft.values[key] = value;
}

function fieldUsesTextarea(field: CheckFieldDefinition): boolean {
  return field.type === 'lines' || field.type === 'rubric';
}

function changeCheckType(index: number, type: EvaluationCheckType) {
  const current = caseForm.checks[index];
  if (!current || current.type === type) return;
  const replacement = createCheckDraft(type, current.dimension);
  replacement.id = current.id;
  caseForm.checks[index] = replacement;
}

function changeCheckDimension(index: number, dimension: EvaluationDimension) {
  const current = caseForm.checks[index];
  if (!current || current.dimension === dimension) return;
  const definitions = checkDefinitionsForDimension(dimension);
  const nextType = definitions[0]?.value;
  if (!nextType) return;
  const replacement = createCheckDraft(nextType, dimension);
  replacement.id = current.id;
  caseForm.checks[index] = replacement;
}

function checkDefinitionsForDimension(dimension: EvaluationDimension) {
  const definition = dimensionDefinition(dimension);
  return definition.checkTypes
    .filter((type) => caseForm.targetType === 'HARNESS_AGENT'
      || !harnessCheckTypes.has(type))
    .map((type) => CHECK_TYPES[type]);
}

function changeTargetType(type: EvaluationTargetType) {
  caseForm.targetType = type;
  if (type === 'AGENT' || type === 'HARNESS_AGENT') {
    caseForm.agentId = agents.value.find((item) =>
      type === 'HARNESS_AGENT'
        ? item.agentType === 'HARNESS'
        : item.agentType !== 'HARNESS',
    )?.agentName ?? '';
  }
  caseForm.checks = caseForm.checks.filter((item) =>
    checkDefinitionsForDimension(item.dimension)
      .some((definition) => definition.value === item.type),
  );
  if (!checkDefinitionsForDimension(newCheckDimension.value)
    .some((definition) => definition.value === newCheckType.value)) {
    newCheckType.value = checkDefinitionsForDimension(
      newCheckDimension.value,
    )[0]?.value ?? 'EXECUTION_SUCCESS';
  }
}

function expectedValueFor(field: ExpectedFieldDefinition, rowValue: unknown): unknown {
  if (field.type === 'lines') {
    return Array.isArray(rowValue)
      ? rowValue.join('\n')
      : String(rowValue ?? '');
  }
  if (field.type === 'number') {
    return rowValue === undefined || rowValue === null
      ? field.defaultValue ?? ''
      : Number(rowValue);
  }
  return String(rowValue ?? '');
}

function openCreateCase() {
  editingCaseId.value = null;
  caseForm.caseKey = '';
  caseForm.name = '';
  caseForm.dimensions = ['TOOL'];
  caseForm.inputMessage = '';
  caseForm.targetType = dimensionDef.value.targetTypes[0];
  caseForm.agentId = availableAgents.value.find((item) => item.loaded)?.agentName
    ?? availableAgents.value[0]?.agentName
    ?? '';
  caseForm.modelRef = models.value.find((item) => item.isDefault)?.modelKey
    ?? models.value[0]?.modelKey
    ?? '';
  caseForm.workflowKey = workflows.value[0]?.workflowKey ?? '';
  caseForm.limit = 8;
  caseForm.waitForSubagents = true;
  caseForm.subagentWaitMs = 300000;
  caseForm.tags = '';
  caseForm.enabled = true;
  resetExpectedValues();
  resetChecks();
  caseDrawer.value = true;
}

function openEditCase(row: EvaluationCase) {
  editingCaseId.value = row.caseId;
  caseForm.caseKey = row.caseKey;
  caseForm.name = row.name;
  caseForm.dimensions = [...row.dimensions];
  caseForm.inputMessage = String(row.input.message ?? row.input.query ?? row.input.prompt ?? '');
  const persistedType = String(row.target?.type ?? '') as EvaluationTargetType;
  caseForm.targetType = dimensionDef.value.targetTypes.includes(persistedType)
    ? persistedType
    : dimensionDef.value.targetTypes[0];
  caseForm.agentId = String(row.target?.agentId ?? '');
  caseForm.modelRef = String(row.target?.modelRef ?? '');
  caseForm.workflowKey = String(row.target?.workflowKey ?? '');
  caseForm.waitForSubagents = row.target?.waitForSubagents !== false;
  caseForm.subagentWaitMs = Number(row.target?.subagentWaitMs ?? 300000);
  caseForm.limit = Number(row.target?.limit ?? 8);
  resetExpectedValues();
  for (const field of dimensionDef.value.expectedFields) {
    caseForm.expectedValues[field.key] = expectedValueFor(field, row.expected?.[field.jsonKey]);
  }
  caseForm.checks = (row.checks ?? [])
    .filter((check) =>
      check.type in CHECK_TYPES
      && check.dimension
      && caseForm.dimensions.includes(check.dimension)
      && checkDefinitionsForDimension(check.dimension)
        .some((item) => item.value === check.type as EvaluationCheckType),
    )
    .map((check) => createCheckDraft(
      check.type as EvaluationCheckType,
      check.dimension,
      check,
    ));
  newCheckDimension.value = caseForm.dimensions[0];
  newCheckType.value = checkDefinitionsForDimension(
    newCheckDimension.value,
  )[0]?.value ?? 'EXECUTION_SUCCESS';
  caseForm.tags = (row.tags ?? []).join(', ');
  caseForm.enabled = row.enabled;
  caseDrawer.value = true;
}

function applyDimensionDefaults() {
  resetExpectedValues();
  resetChecks();
  if (!dimensionDef.value.targetTypes.includes(caseForm.targetType)) {
    changeTargetType(dimensionDef.value.targetTypes[0]);
  }
}

function selectCaseDimension(value: EvaluationDimension) {
  const selected = caseForm.dimensions.includes(value);
  if (selected && caseForm.dimensions.length === 1) {
    ElMessage.warning('至少保留一个评测维度');
    return;
  }
  const candidate = selected
    ? caseForm.dimensions.filter((item) => item !== value)
    : [...caseForm.dimensions, value];
  const definitions = candidate.map(dimensionDefinition);
  const common = definitions[0].targetTypes.filter((type) =>
    definitions.every((definition) => definition.targetTypes.includes(type)));
  if (common.length === 0) {
    ElMessage.warning('所选维度没有共同可用的执行目标类型');
    return;
  }
  const modes = new Set(definitions.map((definition) => definition.ragMode).filter(Boolean));
  if (modes.size > 1) {
    ElMessage.warning('RAG MODEL 和 RAG AGENT 不能组合在同一个案例中');
    return;
  }
  caseForm.dimensions = candidate;
  applyDimensionDefaults();
}

function buildTarget(): Record<string, unknown> {
  if (caseForm.targetType === 'AGENT') {
    return { type: 'AGENT', agentId: caseForm.agentId };
  }
  if (caseForm.targetType === 'HARNESS_AGENT') {
    return {
      type: 'HARNESS_AGENT',
      agentId: caseForm.agentId,
      waitForSubagents: caseForm.waitForSubagents,
      subagentWaitMs: caseForm.subagentWaitMs,
    };
  }
  if (caseForm.targetType === 'WORKFLOW') {
    return { type: 'WORKFLOW', workflowKey: caseForm.workflowKey };
  }
  if (caseForm.targetType === 'MODEL') {
    return { type: 'MODEL', modelRef: caseForm.modelRef };
  }
  return {
    type: 'RAG',
    mode: ragMode.value,
    ...(ragMode.value === 'MODEL'
      ? { modelRef: caseForm.modelRef }
      : { agentId: caseForm.agentId }),
    limit: caseForm.limit,
  };
}

function buildExpected(): Record<string, unknown> {
  const expected: Record<string, unknown> = {};
  for (const field of dimensionDef.value.expectedFields) {
    const raw = caseForm.expectedValues[field.key];
    if (field.output === 'stringList') {
      const values = parseLines(raw);
      if (values.length > 0) expected[field.jsonKey] = values;
    } else if (field.output === 'number') {
      if (raw !== '' && raw !== undefined && raw !== null) {
        expected[field.jsonKey] = Number(raw);
      }
    } else {
      const value = String(raw ?? '').trim();
      if (value) expected[field.jsonKey] = value;
    }
  }
  return expected;
}

function buildChecks(): EvaluationCheck[] {
  return caseForm.checks.map((draft) => {
    const definition = CHECK_TYPES[draft.type];
    const config: Record<string, unknown> = {};
    for (const field of definition.fields) {
      const value = draft.values[field.key];
      if (field.type === 'lines') {
        config[field.key] = parseLines(value);
      } else if (field.type === 'number') {
        config[field.key] = Number(value);
      } else if (field.type === 'boolean') {
        config[field.key] = Boolean(value);
      } else {
        config[field.key] = String(value ?? '').trim();
      }
    }
    return {
      type: draft.type,
      dimension: draft.dimension,
      label: draft.label.trim() || definition.label,
      veto: draft.veto,
      config,
    };
  });
}

function buildCaseRequest(): EvaluationCaseUpsert {
  const input: Record<string, unknown> = {
    [dimensionDef.value.inputKey]: caseForm.inputMessage,
  };
  return {
    caseKey: caseForm.caseKey.trim() || undefined,
    name: caseForm.name.trim(),
    dimensions: [...caseForm.dimensions],
    input,
    target: buildTarget(),
    expected: buildExpected(),
    checks: buildChecks(),
    tags: caseForm.tags
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    enabled: caseForm.enabled,
  };
}

function invalidateCases() {
  void queryClient.invalidateQueries({ queryKey: ['evaluation-cases'] });
  void queryClient.invalidateQueries({ queryKey: ['evaluation-cases-all'] });
}

const saveCaseMutation = useMutation({
  mutationFn: async () => {
    const request = buildCaseRequest();
    if (!request.name) throw new Error('案例名称不能为空');
    return editingCaseId.value
      ? updateEvaluationCase(editingCaseId.value, request)
      : createEvaluationCase(request);
  },
  onSuccess: () => {
    caseDrawer.value = false;
    invalidateCases();
    ElMessage.success('评测案例已保存');
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

const deleteCaseMutation = useMutation({
  mutationFn: deleteEvaluationCase,
  onSuccess: () => {
    invalidateCases();
    ElMessage.success('评测案例已删除');
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

async function confirmDeleteCase(row: EvaluationCase) {
  const ok = await confirmDeleteAction({
    entity: '评测案例',
    name: row.name,
    detail: '删除后不可恢复。',
  });
  if (!ok) return;
  await deleteCaseMutation.mutateAsync(row.caseId);
}

// ==================== 评测包一键导入 ====================

const bundleImportDrawer = ref(false);
const bundleFileInput = ref<HTMLInputElement | null>(null);
const bundleFileName = ref('');
const bundleFile = ref<EvaluationBundleFile | null>(null);
const bundleFileError = ref('');
const bundleBindings = reactive<Record<string, string>>({});
const bundleBindingEntries = computed(() =>
  Object.keys(bundleBindings).map((key) => ({ key, label: bindingLabel(key) })),
);
const evaluationTemplateUrl =
  `${import.meta.env.BASE_URL}templates/evaluation-import-template.xlsx`;

function resetBundleImport() {
  bundleFileName.value = '';
  bundleFile.value = null;
  bundleFileError.value = '';
  Object.keys(bundleBindings).forEach((key) => delete bundleBindings[key]);
  if (bundleFileInput.value) bundleFileInput.value.value = '';
}

function openBundleImport() {
  resetBundleImport();
  bundleImportDrawer.value = true;
}

function chooseBundleFile() {
  bundleFileInput.value?.click();
}

async function selectBundleFile(event: Event) {
  const input = event.target as HTMLInputElement;
  const file = input.files?.[0];
  bundleFileError.value = '';
  bundleFile.value = null;
  bundleFileName.value = '';
  Object.keys(bundleBindings).forEach((key) => delete bundleBindings[key]);
  if (!file) return;
  try {
    const data = await file.arrayBuffer();
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      throw new Error('仅支持 .xlsx 文件');
    }
    const parsed = await parseEvaluationWorkbook(data);
    bundleFile.value = parsed;
    bundleFileName.value = file.name;
    Object.entries(parsed.bindings ?? {}).forEach(([key, value]) => {
      bundleBindings[key] = value;
    });
  } catch (error) {
    bundleFileError.value = errorText(error);
  }
}

const bundleImportMutation = useMutation({
  mutationFn: () => {
    if (!bundleFile.value) throw new Error('请先选择评测 Excel 文件');
    return importEvaluationBundle(
      materializeEvaluationBundle(bundleFile.value, bundleBindings),
    );
  },
  onSuccess: (result) => {
    bundleImportDrawer.value = false;
    invalidateCases();
    invalidateSuites();
    activeTab.value = 'suites';
    ElMessage.success(
      `导入完成：案例新增 ${result.createdCases} / 更新 ${result.updatedCases}，`
      + `评测集新增 ${result.createdSuites} / 更新 ${result.updatedSuites}`,
    );
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

// ==================== 评测集 ====================

const suiteDrawer = ref(false);
const editingSuiteId = ref<string | null>(null);
const suiteForm = reactive({
  suiteKey: '',
  name: '',
  description: '',
  caseIds: [] as string[],
  enabled: true,
});

function invalidateSuites() {
  void queryClient.invalidateQueries({ queryKey: ['evaluation-suites'] });
  void queryClient.invalidateQueries({ queryKey: ['evaluation-suites-all'] });
}

function openCreateSuite() {
  editingSuiteId.value = null;
  suiteForm.suiteKey = '';
  suiteForm.name = '';
  suiteForm.description = '';
  suiteForm.caseIds = [];
  suiteForm.enabled = true;
  suiteDrawer.value = true;
}

function openEditSuite(row: EvaluationSuite) {
  editingSuiteId.value = row.suiteId;
  suiteForm.suiteKey = row.suiteKey;
  suiteForm.name = row.name;
  suiteForm.description = row.description ?? '';
  suiteForm.caseIds = [...row.caseIds];
  suiteForm.enabled = row.enabled;
  suiteDrawer.value = true;
}

const saveSuiteMutation = useMutation({
  mutationFn: async () => {
    const request = {
      suiteKey: suiteForm.suiteKey.trim() || undefined,
      name: suiteForm.name.trim(),
      description: suiteForm.description.trim() || null,
      caseIds: suiteForm.caseIds,
      enabled: suiteForm.enabled,
    };
    if (!request.name) throw new Error('评测集名称不能为空');
    if (!request.caseIds.length) throw new Error('至少选择一个评测案例');
    return editingSuiteId.value
      ? updateEvaluationSuite(editingSuiteId.value, request)
      : createEvaluationSuite(request);
  },
  onSuccess: () => {
    suiteDrawer.value = false;
    invalidateSuites();
    ElMessage.success('评测集已保存');
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

const deleteSuiteMutation = useMutation({
  mutationFn: deleteEvaluationSuite,
  onSuccess: () => {
    invalidateSuites();
    ElMessage.success('评测集已删除');
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

async function confirmDeleteSuite(row: EvaluationSuite) {
  const ok = await confirmDeleteAction({
    entity: '评测集',
    name: row.name,
    detail: '历史运行记录会保留。',
  });
  if (!ok) return;
  await deleteSuiteMutation.mutateAsync(row.suiteId);
}

const runSuiteMutation = useMutation({
  mutationFn: (suiteId: string) => runEvaluationSuite(suiteId),
  onSuccess: (run) => {
    void queryClient.invalidateQueries({ queryKey: ['evaluation-runs'] });
    ElMessage.success('评测集已开始运行');
    openRunDetail(run.evalRunId);
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

function suiteCaseLabel(caseId: string): string {
  const item = allCases.value.find((candidate) => candidate.caseId === caseId);
  return item
    ? `${item.dimensions.map(dimensionLabel).join(' / ')} · ${item.name}`
    : caseId;
}

// ==================== Run ====================

const runDrawer = ref(false);
const runForm = reactive({
  name: '',
  scope: 'cases' as 'cases' | 'suite',
  suiteId: '',
  caseIds: [] as string[],
  agentId: '',
  modelRef: '',
  limit: 8,
  judgeModelRef: '',
  baselineRunId: '',
});
const canStartRun = computed(() =>
  runForm.scope === 'suite'
    ? Boolean(runForm.suiteId)
    : runForm.caseIds.length > 0,
);

function openRunDrawer() {
  runForm.name = '';
  runForm.scope = 'cases';
  runForm.suiteId = '';
  runForm.caseIds = allCases.value.filter((item) => item.enabled).map((item) => item.caseId);
  runForm.agentId = '';
  runForm.modelRef = '';
  runForm.limit = 0;
  runForm.judgeModelRef = '';
  runForm.baselineRunId = '';
  runDrawer.value = true;
}

const runMutation = useMutation({
  mutationFn: () => createEvaluationRun(buildEvaluationRunRequest(runForm)),
  onSuccess: (run) => {
    runDrawer.value = false;
    void queryClient.invalidateQueries({ queryKey: ['evaluation-runs'] });
    ElMessage.success('评测已提交');
    openRunDetail(run.evalRunId);
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

const selectedRunId = ref('');
const detailDrawer = ref(false);
const runDetailQuery = useQuery({
  queryKey: computed(() => ['evaluation-run-detail', selectedRunId.value]),
  queryFn: () => getEvaluationRun(selectedRunId.value),
  enabled: computed(() => detailDrawer.value && Boolean(selectedRunId.value)),
  refetchInterval: 2500,
});
const runDetail = computed(() => runDetailQuery.data.value);
const selectedRun = computed(() => runDetail.value?.run);
const runDetailError = computed(() =>
  runDetailQuery.error.value ? errorText(runDetailQuery.error.value) : '',
);

function openRunDetail(evalRunId: string) {
  selectedRunId.value = evalRunId;
  detailDrawer.value = true;
  comparison.value = null;
  comparisonBaseline.value = '';
}

const cancelMutation = useMutation({
  mutationFn: cancelEvaluationRun,
  onSuccess: () => {
    void queryClient.invalidateQueries({ queryKey: ['evaluation-runs'] });
    void queryClient.invalidateQueries({ queryKey: ['evaluation-run-detail'] });
    ElMessage.success('已请求取消评测');
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

const comparison = ref<EvaluationComparison | null>(null);
const comparisonBaseline = ref('');
const compareMutation = useMutation({
  mutationFn: () => compareEvaluationRuns(selectedRunId.value, comparisonBaseline.value),
  onSuccess: (result) => {
    comparison.value = result;
  },
  onError: (error) => ElMessage.error(errorText(error)),
});

async function confirmCancelRun() {
  const ok = await confirmAction({
    title: '取消本次评测',
    message: '确认取消当前评测吗？',
    detail: '取消后当前评测会停止执行，已完成的案例结果仍会保留。',
    confirmText: '取消评测',
    cancelText: '继续运行',
    tone: 'warning',
  });
  if (!ok) return;
  cancelMutation.mutate(selectedRunId.value);
}

function openTrace(runId: string | null) {
  if (runId) void router.push(traceLink(runId));
}

function checkText(check: Record<string, unknown>): string {
  return `${String(check.label ?? check.type ?? '检查')}：${String(check.reason ?? '')}`;
}

function errorText(error: unknown): string {
  return messageOf(error);
}

function durationDelta(value: number): string {
  return `${value >= 0 ? '+' : '-'}${formatDuration(Math.abs(value))}`;
}
</script>

<template>
  <PageHeader
    title="质量评测"
    subtitle="创建可复用的评测案例，统一验证回答质量、工具调用和知识检索效果。"
  >
    <template #actions>
      <el-button @click="openRunDrawer">开始评测</el-button>
      <el-button type="primary" @click="openCreateCase">新建案例</el-button>
    </template>
  </PageHeader>

  <el-tabs v-model="activeTab" class="main-tabs">
    <el-tab-pane label="评测案例" name="cases">
      <AppCard>
        <div class="filters">
          <el-input
            v-model="caseKeyword"
            clearable
            placeholder="搜索案例名称"
            style="width: 280px"
            @keyup.enter="casePage = 1"
          />
          <el-select v-model="caseDimension" clearable placeholder="全部维度" style="width: 180px">
            <el-option
              v-for="item in dimensions"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
          <el-button @click="casePage = 1">查询</el-button>
        </div>

        <el-alert
          v-if="caseQueryError"
          class="page-alert"
          type="error"
          :closable="false"
          show-icon
          title="评测案例加载失败"
          :description="caseQueryError"
        >
          <template #default>
            <el-button size="small" @click="caseQuery.refetch()">重试</el-button>
          </template>
        </el-alert>

        <el-table v-loading="caseQuery.isLoading.value" :data="cases" row-key="caseId">
          <el-table-column prop="name" label="名称" min-width="220" />
          <el-table-column label="维度" width="140">
            <template #default="{ row }">
              <AppBadge variant="ro">
                {{ row.dimensions.map(dimensionLabel).join(' / ') }}
              </AppBadge>
            </template>
          </el-table-column>
          <el-table-column label="状态" width="90">
            <template #default="{ row }">
              <AppBadge :variant="row.enabled ? 'ok' : 'off'">
                {{ row.enabled ? '启用' : '停用' }}
              </AppBadge>
            </template>
          </el-table-column>
          <el-table-column label="验收规则" min-width="220">
            <template #default="{ row }">
              <span class="muted">{{ caseCheckSummary(row) }}</span>
            </template>
          </el-table-column>
          <el-table-column label="标签" min-width="180">
            <template #default="{ row }">
              <TagSummary v-if="row.tags.length" :tags="row.tags" />
              <span v-else class="muted">—</span>
            </template>
          </el-table-column>
          <el-table-column label="操作" width="150" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openEditCase(row)">编辑</el-button>
              <el-button link type="danger" @click="confirmDeleteCase(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <EmptyState
          v-if="!caseQuery.isLoading.value && cases.length === 0"
          title="还没有评测案例"
          hint="先创建一个评测案例，设置问题、参考结果和验收规则。"
        />
        <DataPager
          v-if="(caseQuery.data.value?.total ?? 0) > 0"
          v-model:page="casePage"
          v-model:page-size="casePageSize"
          :total="caseQuery.data.value?.total ?? 0"
          :disabled="caseQuery.isLoading.value"
        />
      </AppCard>
    </el-tab-pane>

    <el-tab-pane label="评测集" name="suites">
      <AppCard>
        <div class="filters">
          <el-input
            v-model="suiteKeyword"
            clearable
            placeholder="搜索评测集名称"
            style="width: 280px"
            @keyup.enter="suitePage = 1"
          />
          <el-button @click="suitePage = 1">查询</el-button>
          <el-button @click="openBundleImport">导入评测包</el-button>
          <el-button type="primary" @click="openCreateSuite">新建评测集</el-button>
        </div>
        <el-table v-loading="suitesQuery.isLoading.value" :data="suites" row-key="suiteId">
          <el-table-column prop="name" label="名称" min-width="220" />
          <el-table-column prop="suiteKey" label="业务 Key" min-width="180" show-overflow-tooltip />
          <el-table-column label="案例数" width="90">
            <template #default="{ row }">{{ row.caseIds.length }}</template>
          </el-table-column>
          <el-table-column label="版本" width="80">
            <template #default="{ row }">v{{ row.version }}</template>
          </el-table-column>
          <el-table-column label="状态" width="90">
            <template #default="{ row }">
              <AppBadge :variant="row.enabled ? 'ok' : 'off'">
                {{ row.enabled ? '启用' : '停用' }}
              </AppBadge>
            </template>
          </el-table-column>
          <el-table-column label="更新时间" width="160">
            <template #default="{ row }">{{ formatDateTime(row.updatedAtMs) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="210" fixed="right">
            <template #default="{ row }">
              <el-button
                link
                type="primary"
                :disabled="!row.enabled || runSuiteMutation.isPending.value"
                @click="runSuiteMutation.mutate(row.suiteId)"
              >
                一键运行
              </el-button>
              <el-button link @click="openEditSuite(row)">编辑</el-button>
              <el-button link type="danger" @click="confirmDeleteSuite(row)">删除</el-button>
            </template>
          </el-table-column>
        </el-table>
        <EmptyState
          v-if="!suitesQuery.isLoading.value && suites.length === 0"
          title="还没有评测集"
          hint="将一组评测案例保存为评测集，即可一键批量运行。"
        />
        <DataPager
          v-if="(suitesQuery.data.value?.total ?? 0) > 0"
          v-model:page="suitePage"
          v-model:page-size="suitePageSize"
          :total="suitesQuery.data.value?.total ?? 0"
          :disabled="suitesQuery.isLoading.value"
        />
      </AppCard>
    </el-tab-pane>

    <el-tab-pane label="评测运行" name="runs">
      <AppCard>
        <el-alert
          v-if="runsQueryError"
          class="page-alert"
          type="error"
          :closable="false"
          show-icon
          title="评测运行加载失败"
          :description="runsQueryError"
        >
          <template #default>
            <el-button size="small" @click="runsQuery.refetch()">重试</el-button>
          </template>
        </el-alert>
        <el-table v-loading="runsQuery.isLoading.value" :data="runs" row-key="evalRunId">
          <el-table-column prop="name" label="名称" min-width="200" />
          <el-table-column label="状态" width="110">
            <template #default="{ row }">
              <AppBadge :variant="statusTone(row.status)">{{ statusLabel(row.status) }}</AppBadge>
            </template>
          </el-table-column>
          <el-table-column label="通过" width="130">
            <template #default="{ row }">{{ row.passedCases }} / {{ row.totalCases }}（{{ row.passRate }}%）</template>
          </el-table-column>
          <el-table-column label="平均耗时" width="110">
            <template #default="{ row }">{{ formatDuration(row.averageElapsedMs) }}</template>
          </el-table-column>
          <el-table-column label="Token" width="120">
            <template #default="{ row }">
              {{ formatTokens(row.inputTokens) }} / {{ formatTokens(row.outputTokens) }}
            </template>
          </el-table-column>
          <el-table-column label="开始时间" width="160">
            <template #default="{ row }">{{ formatDateTime(row.startedAtMs) }}</template>
          </el-table-column>
          <el-table-column label="操作" width="110" fixed="right">
            <template #default="{ row }">
              <el-button link type="primary" @click="openRunDetail(row.evalRunId)">查看</el-button>
            </template>
          </el-table-column>
        </el-table>
        <EmptyState
          v-if="!runsQuery.isLoading.value && runs.length === 0"
          title="还没有评测运行"
          hint="从右上角“开始评测”启动第一批案例。"
        />
        <DataPager
          v-if="(runsQuery.data.value?.total ?? 0) > 0"
          v-model:page="runPage"
          v-model:page-size="runPageSize"
          :total="runsQuery.data.value?.total ?? 0"
          :disabled="runsQuery.isLoading.value"
        />
      </AppCard>
    </el-tab-pane>
  </el-tabs>

  <el-drawer
    v-model="caseDrawer"
    :title="editingCaseId ? '编辑评测案例' : '新建评测案例'"
    size="min(860px, 96vw)"
    destroy-on-close
  >
    <el-form label-position="top" class="case-form">
      <section class="form-section">
        <header class="form-section__hd">
          <span class="form-section__index">01</span>
          <div>
            <h3>基本信息</h3>
            <p>设置案例名称和状态，便于后续检索与复用。</p>
          </div>
        </header>
        <div class="form-grid form-grid--2">
          <el-form-item label="案例名称" required class="span-2">
            <el-input
              v-model="caseForm.name"
              maxlength="80"
              show-word-limit
              placeholder="例如：订单查询必须调用工具"
            />
          </el-form-item>
          <el-form-item label="状态">
            <el-switch
              v-model="caseForm.enabled"
              active-text="启用"
              inactive-text="停用"
            />
            <div class="field-note">停用后保留配置，但不会参与新的评测。</div>
          </el-form-item>
          <el-form-item label="标签">
            <el-input v-model="caseForm.tags" placeholder="例如：退款, 只读" />
            <div class="field-note">多个标签使用逗号分隔。</div>
          </el-form-item>
        </div>
      </section>

      <section class="form-section">
        <header class="form-section__hd">
          <span class="form-section__index">02</span>
          <div>
            <h3>评测场景</h3>
            <p>选择主要验证的能力，并填写本次评测的问题。</p>
          </div>
        </header>
        <el-form-item label="评测维度（可多选）" required>
          <div class="dimension-grid" role="group" aria-label="评测维度">
            <button
              v-for="item in dimensions"
              :key="item.value"
              type="button"
              class="dimension-option"
              :class="{ on: caseForm.dimensions.includes(item.value) }"
              role="checkbox"
              :aria-checked="caseForm.dimensions.includes(item.value)"
              @click="selectCaseDimension(item.value)"
            >
              <b>{{ item.label }}</b>
              <span>{{ item.hint }}</span>
            </button>
          </div>
        </el-form-item>
        <el-form-item label="评测问题" required>
          <el-input
            v-model="caseForm.inputMessage"
            type="textarea"
            :rows="4"
            placeholder="填写用于调用 Agent 或知识库的完整问题"
          />
        </el-form-item>
        <div class="form-grid form-grid--target">
          <el-form-item label="执行目标类型" required>
            <el-select
              :model-value="caseForm.targetType"
              @change="changeTargetType($event)"
            >
              <el-option
                v-for="type in availableTargetTypes"
                :key="type"
                :label="targetTypeLabels[type]"
                :value="type"
              />
            </el-select>
            <div class="field-note">
              同一评测维度可以允许多种执行入口，本次 Case 只选择一个。
            </div>
          </el-form-item>
          <el-form-item v-if="needsAgent" label="执行智能体" required>
            <el-select v-model="caseForm.agentId" filterable clearable>
              <el-option
                v-for="item in agents"
                :key="item.agentName"
                :label="`${item.displayName}（${item.agentName}）${item.loaded ? '' : ' · 未装配'}`"
                :value="item.agentName"
              />
            </el-select>
          </el-form-item>
          <template v-if="isHarnessTarget">
            <el-form-item label="异步子 Agent 等待策略">
              <el-switch
                v-model="caseForm.waitForSubagents"
                active-text="等待完成后评分"
                inactive-text="父 Run 结束即评分"
              />
              <div class="field-note">
                Harness 异步派发的子 Agent 可能晚于父 Agent 结束。
              </div>
            </el-form-item>
            <el-form-item v-if="caseForm.waitForSubagents" label="最大等待时间（毫秒）">
              <el-input-number
                v-model="caseForm.subagentWaitMs"
                :min="1000"
                :max="1800000"
                :step="30000"
                controls-position="right"
              />
            </el-form-item>
          </template>
          <el-form-item v-if="needsWorkflow" label="执行工作流" required>
            <el-select v-model="caseForm.workflowKey" filterable clearable>
              <el-option
                v-for="item in workflows"
                :key="item.workflowKey"
                :label="`${item.displayName}（${item.workflowKey}）`"
                :value="item.workflowKey"
              />
            </el-select>
          </el-form-item>
          <el-form-item v-if="needsModel" label="回答模型" required>
            <el-select v-model="caseForm.modelRef" filterable clearable>
              <el-option
                v-for="item in models"
                :key="item.modelKey"
                :label="item.displayName"
                :value="item.modelKey"
              />
            </el-select>
          </el-form-item>
          <el-form-item v-if="needsLimit" label="知识片段数量">
            <el-input-number
              v-model="caseForm.limit"
              :min="1"
              :max="20"
              controls-position="right"
            />
            <div class="field-note">从知识库中选取并参与回答的相关片段数量。</div>
          </el-form-item>
          <el-form-item v-if="caseForm.targetType === 'RAG'" label="RAG 执行模式">
            <el-input :model-value="ragMode" disabled />
          </el-form-item>
        </div>
      </section>
      <section class="form-section">
        <header class="form-section__hd">
          <span class="form-section__index">03</span>
          <div>
            <h3>参考结果</h3>
            <p>用于人工复核和辅助判断，可按实际情况选填。</p>
          </div>
        </header>
        <div class="form-grid form-grid--2">
          <el-form-item
            v-for="field in visibleExpectedFields"
            :key="field.key"
            :label="field.label"
            :class="{ 'span-2': field.type !== 'number' }"
          >
            <el-input
              v-if="field.type === 'text' || field.type === 'textarea' || field.type === 'lines'"
              :model-value="String(caseForm.expectedValues[field.key] ?? '')"
              :type="field.type === 'text' ? 'text' : 'textarea'"
              :rows="field.type === 'lines' ? 4 : 3"
              :placeholder="field.placeholder"
              @update:model-value="setExpectedValue(field.key, $event)"
            />
            <el-input-number
              v-else-if="field.type === 'number'"
              :model-value="Number(caseForm.expectedValues[field.key] ?? 0)"
              :min="0"
              controls-position="right"
              @update:model-value="setExpectedValue(field.key, $event)"
            />
          </el-form-item>
        </div>
      </section>

      <section class="form-section">
        <header class="form-section__hd">
          <span class="form-section__index">04</span>
          <div>
            <h3>验收规则</h3>
            <p>规则全部通过时案例通过；关键条件失败会直接判定案例失败。</p>
          </div>
        </header>
        <div class="check-list">
          <article v-for="(draft, index) in caseForm.checks" :key="draft.id" class="check-card">
            <header class="check-card__head">
              <span class="check-card__index">规则 {{ index + 1 }}</span>
              <el-select
                :model-value="draft.dimension"
                style="width: 150px"
                @change="changeCheckDimension(index, $event)"
              >
                <el-option
                  v-for="dimension in caseForm.dimensions"
                  :key="dimension"
                  :label="dimensionLabel(dimension)"
                  :value="dimension"
                />
              </el-select>
              <el-select
                :model-value="draft.type"
                style="width: 220px"
                @change="changeCheckType(index, $event)"
              >
                <el-option
                  v-for="item in checkDefinitionsForDimension(draft.dimension)"
                  :key="item.value"
                  :label="item.label"
                  :value="item.value"
                />
              </el-select>
              <el-button link type="danger" @click="removeCheck(index)">移除</el-button>
            </header>
            <p class="check-desc">{{ checkDefinition(draft.type).description }}</p>
            <div class="check-card__settings">
              <el-form-item label="规则名称">
                <el-input v-model="draft.label" />
              </el-form-item>
              <div class="key-condition">
                <span>关键条件</span>
                <el-switch v-model="draft.veto" />
              </div>
            </div>
            <div v-if="checkDefinition(draft.type).fields.length" class="form-grid form-grid--2 check-fields">
              <el-form-item
                v-for="field in checkDefinition(draft.type).fields"
                :key="field.key"
                :label="field.label"
                :class="{ 'span-2': field.type !== 'number' }"
              >
                <el-input
                  v-if="field.type === 'text' || fieldUsesTextarea(field)"
                  :model-value="String(draft.values[field.key] ?? '')"
                  :type="fieldUsesTextarea(field) ? 'textarea' : 'text'"
                  :rows="field.type === 'lines' ? 4 : 5"
                  :placeholder="field.placeholder"
                  @update:model-value="setCheckValue(draft, field.key, $event)"
                />
                <el-input-number
                  v-else-if="field.type === 'number'"
                  :model-value="Number(draft.values[field.key] ?? 0)"
                  :min="0"
                  controls-position="right"
                  @update:model-value="setCheckValue(draft, field.key, $event)"
                />
                <el-select
                  v-else-if="field.type === 'select'"
                  :model-value="String(draft.values[field.key] ?? '')"
                  @update:model-value="setCheckValue(draft, field.key, $event)"
                >
                  <el-option
                    v-for="option in field.options ?? []"
                    :key="option.value"
                    :label="option.label"
                    :value="option.value"
                  />
                </el-select>
                <el-switch
                  v-else-if="field.type === 'boolean'"
                  :model-value="Boolean(draft.values[field.key])"
                  @update:model-value="setCheckValue(draft, field.key, $event)"
                />
              </el-form-item>
            </div>
          </article>
        </div>
        <div class="add-check">
          <el-select
            :model-value="newCheckDimension"
            style="width: 150px"
            @change="changeNewCheckDimension($event)"
          >
            <el-option
              v-for="dimension in caseForm.dimensions"
              :key="dimension"
              :label="dimensionLabel(dimension)"
              :value="dimension"
            />
          </el-select>
          <el-select v-model="newCheckType" style="width: 220px">
            <el-option
              v-for="item in checkDefinitionsForDimension(newCheckDimension)"
              :key="item.value"
              :label="item.label"
              :value="item.value"
            />
          </el-select>
          <el-button @click="addCheck">添加验收规则</el-button>
        </div>
      </section>
    </el-form>
    <template #footer>
      <el-button @click="caseDrawer = false">取消</el-button>
      <el-button
        type="primary"
        :loading="saveCaseMutation.isPending.value"
        @click="saveCaseMutation.mutate()"
      >
        {{ editingCaseId ? '保存修改' : '创建案例' }}
      </el-button>
    </template>
  </el-drawer>

  <el-drawer
    v-model="bundleImportDrawer"
    title="导入评测包"
    size="min(680px, 96vw)"
    destroy-on-close
  >
    <el-alert
      type="info"
      :closable="false"
      show-icon
      title="上传 Excel，同时创建或更新评测案例和评测集"
      description="只上传一个 .xlsx 文件。按稳定 Key 幂等导入，重复导入不会产生重复数据。"
    />
    <div class="bundle-file-picker">
      <input
        ref="bundleFileInput"
        type="file"
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        class="bundle-file-input"
        @change="selectBundleFile"
      />
      <el-button @click="chooseBundleFile">选择 Excel 文件</el-button>
      <a
        class="bundle-template-link"
        :href="evaluationTemplateUrl"
        download="evaluation-import-template.xlsx"
      >
        下载评测数据 Excel
      </a>
    </div>
    <div class="bundle-file-name">
      <span class="field-note">{{ bundleFileName || '尚未选择文件' }}</span>
    </div>
    <div class="bundle-guide">
      <strong>Excel 结构</strong>
      <span>只有三个 Sheet：资源绑定、评测数据、评测集。</span>
      <span>评测数据一行一条；预期信息和检查规则用 JSON 列保存；评测集 caseKeys 按顺序用 | 分隔。</span>
    </div>
    <el-alert
      v-if="bundleFileError"
      class="page-alert"
      type="error"
      :closable="false"
      show-icon
      title="评测包读取失败"
      :description="bundleFileError"
    />
    <template v-if="bundleFile">
      <div class="bundle-summary">
        <strong>{{ bundleFile.title || '未命名评测包' }}</strong>
        <span>包含 {{ bundleFile.cases.length }} 条案例、{{ bundleFile.suites?.length ?? 0 }} 个评测集</span>
      </div>
      <el-form v-if="bundleBindingEntries.length" label-position="top" class="run-form">
        <el-form-item label="当前环境资源绑定">
          <div class="field-note">
            文件中的资源占位符会在提交前替换成下面选择的真实资源。
          </div>
        </el-form-item>
        <div class="run-grid">
          <el-form-item
            v-for="entry in bundleBindingEntries"
            :key="entry.key"
            :label="entry.label"
            required
          >
            <el-select
              v-if="entry.key === 'modelRef'"
              v-model="bundleBindings[entry.key]"
              filterable
              allow-create
              style="width: 100%"
              placeholder="选择模型 Key"
            >
              <el-option
                v-for="item in models"
                :key="item.modelKey"
                :label="`${item.displayName}（${item.modelKey}）`"
                :value="item.modelKey"
              />
            </el-select>
            <el-select
              v-else-if="entry.key === 'agentId' || entry.key === 'harnessAgentId' || entry.key === 'ragAgentId'"
              v-model="bundleBindings[entry.key]"
              filterable
              allow-create
              style="width: 100%"
              placeholder="选择或输入 Agent ID"
            >
              <el-option
                v-for="item in agents.filter((agent) =>
                  entry.key !== 'harnessAgentId' || agent.agentType === 'HARNESS')"
                :key="item.agentName"
                :label="`${item.displayName}（${item.agentName} · ${item.agentType}）`"
                :value="item.agentName"
              />
            </el-select>
            <el-input
              v-else
              v-model="bundleBindings[entry.key]"
              placeholder="填写当前环境的资源标识"
            />
          </el-form-item>
        </div>
      </el-form>
    </template>
    <template #footer>
      <el-button @click="bundleImportDrawer = false">取消</el-button>
      <el-button
        type="primary"
        :loading="bundleImportMutation.isPending.value"
        :disabled="!bundleFile"
        @click="bundleImportMutation.mutate()"
      >
        开始导入
      </el-button>
    </template>
  </el-drawer>

  <el-drawer
    v-model="suiteDrawer"
    :title="editingSuiteId ? '编辑评测集' : '新建评测集'"
    size="min(680px, 96vw)"
    destroy-on-close
  >
    <el-form label-position="top" class="run-form">
      <el-form-item label="评测集名称" required>
        <el-input v-model="suiteForm.name" placeholder="例如：退款 Agent 发布回归集" />
      </el-form-item>
      <el-form-item label="业务 Key">
        <el-input v-model="suiteForm.suiteKey" placeholder="留空自动生成；建议保持稳定" />
      </el-form-item>
      <el-form-item label="说明">
        <el-input
          v-model="suiteForm.description"
          type="textarea"
          :rows="3"
          placeholder="说明适用场景、发布门禁用途等"
        />
      </el-form-item>
      <el-form-item label="评测案例" required>
        <el-select
          v-model="suiteForm.caseIds"
          multiple
          filterable
          style="width: 100%"
          placeholder="选择要纳入评测集的案例"
        >
          <el-option
            v-for="item in allCases"
            :key="item.caseId"
            :label="suiteCaseLabel(item.caseId)"
            :value="item.caseId"
          />
        </el-select>
        <div class="field-note">
          已选择 {{ suiteForm.caseIds.length }} 个案例；一键运行时按这里的选择顺序展开，停用案例会自动跳过。
        </div>
      </el-form-item>
      <el-form-item>
        <el-switch
          v-model="suiteForm.enabled"
          active-text="启用"
          inactive-text="停用"
        />
      </el-form-item>
      <el-alert
        v-if="editingSuiteId"
        type="info"
        :closable="false"
        show-icon
        title="保存后会生成新版本；历史运行仍保留各自的版本和案例快照。"
      />
    </el-form>
    <template #footer>
      <el-button @click="suiteDrawer = false">取消</el-button>
      <el-button
        type="primary"
        :loading="saveSuiteMutation.isPending.value"
        @click="saveSuiteMutation.mutate()"
      >
        {{ editingSuiteId ? '保存新版本' : '创建评测集' }}
      </el-button>
    </template>
  </el-drawer>

  <el-drawer
    v-model="runDrawer"
    title="启动评测"
    size="min(720px, 96vw)"
    destroy-on-close
  >
    <el-form label-position="top" class="run-form">
      <section class="run-section">
        <header>
          <h3>运行范围</h3>
          <p>选择直接评测案例，或者直接运行一个已保存的评测集。</p>
        </header>
        <el-form-item label="运行名称（可选）">
          <el-input v-model="runForm.name" placeholder="例如：9 月模型效果回归" />
        </el-form-item>
        <el-form-item label="评测方式" required>
          <el-radio-group v-model="runForm.scope">
            <el-radio-button value="cases">单个 / 多个案例</el-radio-button>
            <el-radio-button value="suite">评测集</el-radio-button>
          </el-radio-group>
        </el-form-item>
        <template v-if="runForm.scope === 'cases'">
          <el-form-item label="评测案例" required>
            <el-select
              v-model="runForm.caseIds"
              multiple
              filterable
              placeholder="选择评测案例"
            >
              <el-option
                v-for="item in allCases"
                :key="item.caseId"
                :label="`${item.dimensions.map(dimensionLabel).join(' / ')} · ${item.name}`"
                :value="item.caseId"
                :disabled="!item.enabled"
              />
            </el-select>
            <div class="field-note">
              已选择 {{ runForm.caseIds.length }} 个案例；停用案例不会参与本次评测。
            </div>
          </el-form-item>
        </template>
        <template v-else>
          <el-form-item label="评测集" required>
            <el-select
              v-model="runForm.suiteId"
              filterable
              placeholder="选择评测集"
              style="width: 100%"
            >
              <el-option
                v-for="item in allSuites"
                :key="item.suiteId"
                :label="`${item.name} · v${item.version} · ${item.caseIds.length} 个案例`"
                :value="item.suiteId"
                :disabled="!item.enabled"
              />
            </el-select>
            <div class="field-note">
              将按评测集顺序展开启用案例；停用案例自动跳过，运行时冻结当前版本和案例快照。
            </div>
          </el-form-item>
        </template>
      </section>

      <section v-if="runForm.scope === 'cases'" class="run-section">
        <header>
          <h3>执行对象</h3>
          <p>默认使用每个案例自己的目标；这里填写后会覆盖同名字段。</p>
        </header>
        <div class="run-grid">
          <el-form-item label="Agent 覆盖（可选）">
            <el-select v-model="runForm.agentId" filterable clearable placeholder="选择智能体">
              <el-option
                v-for="item in agents"
                :key="item.agentName"
                :label="`${item.displayName}（${item.agentType}）${item.loaded ? '' : ' · 未装配'}`"
                :value="item.agentName"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="模型覆盖（可选）">
            <el-select v-model="runForm.modelRef" filterable clearable placeholder="选择回答模型">
              <el-option
                v-for="item in models"
                :key="item.modelKey"
                :label="item.displayName"
                :value="item.modelKey"
              />
            </el-select>
          </el-form-item>
          <el-form-item label="知识片段数量覆盖">
            <el-input-number v-model="runForm.limit" :min="0" :max="20" controls-position="right" />
            <div class="field-note">0 表示使用案例自身 Top-K。</div>
          </el-form-item>
        </div>
      </section>

      <el-alert
        v-if="runForm.scope === 'suite'"
        class="page-alert"
        type="info"
        :closable="false"
        show-icon
        title="评测集运行使用每个案例自己的执行目标"
        description="这里不填写 Run 级目标覆盖；如需统一覆盖目标，请选择单个 / 多个案例方式。"
      />

      <section class="run-section">
        <header>
          <h3>对比与辅助评估</h3>
          <p>可选择一个语义评判模型和历史运行作为对比基线。</p>
        </header>
        <div class="run-grid">
          <el-form-item label="语义评判模型（可选）">
            <el-select
              v-model="runForm.judgeModelRef"
              filterable
              clearable
              placeholder="选择评判模型"
            >
              <el-option
                v-for="item in models"
                :key="item.modelKey"
                :label="item.displayName"
                :value="item.modelKey"
              />
            </el-select>
            <div class="field-note">用于语义质量辅助评估，不参与规则通过率。</div>
          </el-form-item>
          <el-form-item label="对比基线（可选）">
            <el-select
              v-model="runForm.baselineRunId"
              clearable
              filterable
              placeholder="选择历史运行"
            >
              <el-option
                v-for="item in completedRuns"
                :key="item.evalRunId"
                :label="`${item.name} · ${item.passRate}%`"
                :value="item.evalRunId"
              />
            </el-select>
          </el-form-item>
        </div>
      </section>
    </el-form>
    <template #footer>
      <el-button @click="runDrawer = false">取消</el-button>
      <el-button
        type="primary"
        :loading="runMutation.isPending.value"
        :disabled="!canStartRun"
        @click="runMutation.mutate()"
      >
        开始评测
      </el-button>
    </template>
  </el-drawer>

  <el-drawer
    v-model="detailDrawer"
    title="评测结果"
    size="min(1120px, 96vw)"
  >
    <el-alert
      v-if="runDetailError"
      class="page-alert"
      type="error"
      :closable="false"
      show-icon
      title="评测结果加载失败"
      :description="runDetailError"
    >
      <template #default>
        <el-button size="small" @click="runDetailQuery.refetch()">重试</el-button>
      </template>
    </el-alert>
    <div
      v-if="selectedRun"
      v-loading="runDetailQuery.isLoading.value"
      class="detail"
    >
      <div class="metrics">
        <MetricCard label="通过率" :value="String(selectedRun.passRate)" unit="%" :footer="`${selectedRun.passedCases} / ${selectedRun.totalCases}`" />
        <MetricCard label="平均耗时" :value="formatDuration(selectedRun.averageElapsedMs)" :footer="`P95 ${formatDuration(selectedRun.p95ElapsedMs)}`" />
        <MetricCard label="输入 Token" :value="formatTokens(selectedRun.inputTokens)" />
        <MetricCard label="输出 Token" :value="formatTokens(selectedRun.outputTokens)" />
      </div>

      <div class="detail-actions">
        <AppBadge :variant="statusTone(selectedRun.status)">{{ statusLabel(selectedRun.status) }}</AppBadge>
        <el-button
          v-if="selectedRun.status === 'PENDING' || selectedRun.status === 'RUNNING'"
          size="small"
          :loading="cancelMutation.isPending.value"
          @click="confirmCancelRun"
        >
          取消评测
        </el-button>
        <el-select v-model="comparisonBaseline" size="small" clearable placeholder="选择基线运行" style="width: 260px">
          <el-option
            v-for="item in completedRuns.filter((run) => run.evalRunId !== selectedRunId)"
            :key="item.evalRunId"
            :label="`${item.name} · ${item.passRate}%`"
            :value="item.evalRunId"
          />
        </el-select>
        <el-button size="small" :disabled="!comparisonBaseline" @click="compareMutation.mutate()">对比基线</el-button>
      </div>

      <div v-if="comparison" class="comparison">
        <span>通过率 {{ comparison.passRateDelta >= 0 ? '+' : '' }}{{ comparison.passRateDelta }}%</span>
        <span>耗时 {{ durationDelta(comparison.elapsedMsDelta) }}</span>
        <span>输入 Token {{ comparison.inputTokensDelta >= 0 ? '+' : '' }}{{ comparison.inputTokensDelta }}</span>
        <span>输出 Token {{ comparison.outputTokensDelta >= 0 ? '+' : '' }}{{ comparison.outputTokensDelta }}</span>
      </div>

      <el-table :data="runDetail?.dimensions ?? []" class="dimension-table">
        <el-table-column label="维度" min-width="130">
          <template #default="{ row }">{{ dimensionLabel(row.dimension) }}</template>
        </el-table-column>
        <el-table-column label="通过" width="130">
          <template #default="{ row }">{{ row.passed }} / {{ row.total }}（{{ row.passRate }}%）</template>
        </el-table-column>
        <el-table-column label="平均耗时" width="120">
          <template #default="{ row }">{{ formatDuration(row.averageElapsedMs) }}</template>
        </el-table-column>
        <el-table-column label="Token" width="150">
          <template #default="{ row }">{{ formatTokens(row.inputTokens) }} / {{ formatTokens(row.outputTokens) }}</template>
        </el-table-column>
      </el-table>

      <el-table :data="runDetail?.results ?? []" row-key="id" class="result-table">
        <el-table-column type="expand">
          <template #default="{ row }">
            <div class="result-detail">
              <h4>答案</h4>
              <pre>{{ row.answer || '（无答案）' }}</pre>
              <h4>检查结果</h4>
              <div v-for="(check, index) in row.checks" :key="index" class="check-row" :class="{ fail: !check.passed }">
                {{ check.passed ? '通过' : '失败' }} · {{ checkText(check) }}
              </div>
              <h4>证据</h4>
              <pre>{{ JSON.stringify(row.evidence, null, 2) }}</pre>
              <template v-if="Object.keys(row.judge ?? {}).length">
                <h4>语义质量评估</h4>
                <pre>{{ JSON.stringify(row.judge, null, 2) }}</pre>
              </template>
            </div>
          </template>
        </el-table-column>
        <el-table-column prop="caseName" label="案例" min-width="220" />
        <el-table-column label="维度" width="180">
          <template #default="{ row }">
            {{ row.dimensions.map(dimensionLabel).join(' / ') }}
          </template>
        </el-table-column>
        <el-table-column label="结果" width="90">
          <template #default="{ row }">
            <AppBadge :variant="row.passed ? 'ok' : 'err'">{{ row.passed ? '通过' : '失败' }}</AppBadge>
          </template>
        </el-table-column>
        <el-table-column label="耗时" width="100">
          <template #default="{ row }">{{ formatDuration(row.elapsedMs) }}</template>
        </el-table-column>
        <el-table-column label="Token" width="110">
          <template #default="{ row }">{{ row.inputTokens + row.outputTokens }}</template>
        </el-table-column>
        <el-table-column label="操作" width="120">
          <template #default="{ row }">
            <el-button v-if="row.traceRunId" link type="primary" @click="openTrace(row.traceRunId)">执行链路</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
    <p v-else-if="runDetailQuery.isLoading.value" class="detail-state">
      正在读取评测结果…
    </p>
  </el-drawer>
</template>

<style scoped>
.main-tabs {
  margin-top: 4px;
}
.page-alert {
  margin-bottom: var(--s4);
}
.filters,
.detail-actions,
.comparison {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 10px;
  margin-bottom: 16px;
}
.comparison {
  padding: 12px 14px;
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  color: var(--t2);
  font-size: 13px;
}
.muted,
.hint {
  color: var(--t3);
  font-size: 12.5px;
}
.hint {
  margin-top: 6px;
  line-height: 1.6;
}
.form :deep(.el-form-item) {
  margin-bottom: 16px;
}
.run-form {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
  padding-bottom: var(--s5);
}
.run-form :deep(.el-form-item) {
  margin-bottom: 0;
}
.run-form :deep(.el-select),
.run-form :deep(.el-input-number) {
  width: 100%;
}
.run-section {
  padding: var(--s5);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
}
.run-section > header {
  margin-bottom: var(--s4);
}
.run-section > header h3 {
  margin: 0;
  color: var(--t1);
  font-size: 15px;
  font-weight: 600;
}
.run-section > header p {
  margin: 5px 0 0;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
}
.run-section > .el-form-item + .el-form-item {
  margin-top: var(--s4);
}
.run-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s4);
  align-items: start;
}
.detail-state {
  padding: var(--s8);
  color: var(--t3);
  text-align: center;
}
.case-form {
  display: flex;
  flex-direction: column;
  gap: var(--s4);
  padding-bottom: var(--s5);
}
.case-form :deep(.el-form-item) {
  margin-bottom: 0;
}
.case-form :deep(.el-select),
.case-form :deep(.el-input-number) {
  width: 100%;
}
.form-section {
  padding: var(--s5);
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
}
.form-section__hd {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--s3);
  align-items: start;
  margin-bottom: var(--s4);
}
.form-section__index {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--r-sm);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font: 600 11.5px/1 var(--mono);
}
.form-section__hd h3 {
  margin: 2px 0 0;
  color: var(--t1);
  font-size: 15px;
  font-weight: 600;
}
.form-section__hd p {
  margin: 5px 0 0;
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.6;
}
.form-grid {
  display: grid;
  gap: var(--s4);
  align-items: start;
}
.form-grid--2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.form-grid--target {
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  margin-top: var(--s4);
}
.span-2 {
  grid-column: 1 / -1;
}
.field-note {
  margin-top: 6px;
  color: var(--t3);
  font-size: 12px;
  line-height: 1.6;
}
.dimension-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s2);
  width: 100%;
}
.dimension-option {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-height: 76px;
  padding: 11px 12px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
  color: var(--t2);
  font-family: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease),
    color var(--dur) var(--ease);
}
.dimension-option:hover {
  border-color: var(--pri-line);
  background: var(--panel);
}
.dimension-option.on {
  border-color: var(--pri);
  background: var(--pri-soft);
  color: var(--pri-ink);
  box-shadow: inset 0 0 0 1px var(--pri);
}
.dimension-option:focus-visible {
  outline: 2px solid var(--pri);
  outline-offset: 2px;
}
.dimension-option b {
  color: inherit;
  font-size: 13px;
  font-weight: 600;
}
.dimension-option span {
  color: var(--t3);
  font-size: 11.5px;
  line-height: 1.55;
}
.optional-settings {
  margin-top: var(--s4);
}
.optional-settings :deep(.el-collapse-item__header) {
  min-height: 42px;
  color: var(--t2);
  font-size: 13px;
}
.check-list {
  display: grid;
  gap: 12px;
}
.check-card {
  padding: var(--s4);
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.check-card__head {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  align-items: center;
  gap: var(--s2);
}
.check-card__index {
  padding: 3px 7px;
  border-radius: var(--r-xs);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
}
.check-desc {
  margin: 9px 0 var(--s4);
  color: var(--t3);
  font-size: 12.5px;
  line-height: 1.65;
}
.check-card__settings {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(220px, 0.8fr);
  gap: var(--s4);
  align-items: end;
  padding-bottom: var(--s4);
}
.key-condition {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: 4px var(--s3);
  align-items: center;
  min-height: 32px;
}
.key-condition > span {
  color: var(--t2);
  font-size: 13px;
  font-weight: 500;
}
.check-fields {
  padding-top: var(--s4);
  border-top: 1px solid var(--bd);
}
.check-card :deep(.el-form-item:last-child) {
  margin-bottom: 0;
}
.add-check {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: var(--s4);
}
.add-check :deep(.el-select) {
  flex: 1;
  max-width: 320px;
}
.bundle-file-picker {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  align-items: center;
  margin: var(--s5) 0;
}
.bundle-template-link {
  color: var(--pri);
  font-size: 12.5px;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.bundle-file-name {
  min-height: 20px;
  margin: -4px 0 var(--s4);
}
.bundle-guide {
  display: grid;
  gap: 4px;
  padding: 12px 14px;
  margin: var(--s4) 0;
  color: var(--t2);
  font-size: 12.5px;
  line-height: 1.65;
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.bundle-guide strong {
  color: var(--t1);
  font-size: 13px;
}
.bundle-file-input {
  display: none;
}
.bundle-summary {
  display: flex;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 14px;
  margin-bottom: var(--s4);
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.bundle-summary span {
  color: var(--t3);
  font-size: 12.5px;
}
.mono :deep(textarea),
.result-detail pre {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
}
.metrics {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}
.dimension-table {
  margin-bottom: 16px;
}
.result-table {
  margin-top: 4px;
}
.result-detail {
  padding: 8px 24px 16px;
}
.result-detail h4 {
  margin: 14px 0 6px;
}
.result-detail pre {
  max-height: 280px;
  overflow: auto;
  padding: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  background: var(--panel-soft);
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
}
.check-row {
  padding: 6px 9px;
  margin-bottom: 5px;
  color: var(--grn);
  background: color-mix(in srgb, var(--grn) 7%, transparent);
  border-radius: var(--r-sm);
}
.check-row.fail {
  color: var(--red);
  background: color-mix(in srgb, var(--red) 7%, transparent);
}
@media (max-width: 900px) {
  .metrics {
    grid-template-columns: 1fr 1fr;
  }
  .run-section {
    padding: var(--s4);
  }
  .run-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .form-section {
    padding: var(--s4);
  }
  .form-grid--2,
  .check-card__settings {
    grid-template-columns: minmax(0, 1fr);
  }
  .span-2 {
    grid-column: auto;
  }
  .dimension-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .check-card__head {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .check-card__index {
    grid-column: 1 / -1;
    width: fit-content;
  }
  .add-check {
    align-items: stretch;
    flex-direction: column;
  }
  .add-check :deep(.el-select) {
    width: 100%;
    max-width: none;
  }
}
@media (max-width: 560px) {
  .metrics {
    grid-template-columns: minmax(0, 1fr);
  }
  .detail-actions :deep(.el-select) {
    width: 100% !important;
  }
}
</style>
