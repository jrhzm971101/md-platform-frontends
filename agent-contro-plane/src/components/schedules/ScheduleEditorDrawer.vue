<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { ElMessage } from 'element-plus';
import {
  createSchedule,
  enableSchedule,
  updateSchedule,
  validateSchedule,
  type AgentSchedule,
  type AgentScheduleValidation,
} from '@/api/schedules';
import type { AgentRow, PromptEntity } from '@/api/controlplane/types';
import { toSchedulePayload } from '@/features/schedules/presentation';
import { messageOf } from '@/features/controlplane/feedback';

const props = defineProps<{
  modelValue: boolean;
  schedule: AgentSchedule | null;
  agents: AgentRow[];
  prompts: PromptEntity[];
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  saved: [schedule: AgentSchedule];
}>();

const form = reactive({
  displayName: '',
  description: '',
  agentName: '',
  inputMode: 'TEXT' as 'PROMPT' | 'TEXT',
  promptKey: '',
  taskText: '',
  scheduleMode: 'CRON' as AgentSchedule['scheduleMode'],
  cronExpression: '0 0 9 * * ?',
  fixedIntervalSeconds: 3600,
  zoneId: 'Asia/Shanghai',
  misfirePolicy: 'DO_NOTHING' as AgentSchedule['misfirePolicy'],
  concurrencyPolicy: 'SKIP' as AgentSchedule['concurrencyPolicy'],
  sessionPolicy: 'SAME_DAY' as AgentSchedule['sessionPolicy'],
  runTimeoutMinutes: 30,
});

const validation = ref<AgentScheduleValidation | null>(null);
const validating = ref(false);
const saving = ref(false);
const error = ref('');
const isEdit = computed(() => Boolean(props.schedule));

watch(
  () => [props.modelValue, props.schedule, props.agents.length] as const,
  ([open]) => {
    if (!open) return;
    error.value = '';
    validation.value = null;
    const source = props.schedule;
    form.displayName = source?.displayName ?? '';
    form.description = source?.description ?? '';
    form.agentName = source?.agentName ?? props.agents[0]?.agentName ?? '';
    form.inputMode = source?.promptKey ? 'PROMPT' : 'TEXT';
    form.promptKey = source?.promptKey ?? '';
    form.taskText = source?.taskText ?? '';
    form.scheduleMode = source?.scheduleMode ?? 'CRON';
    form.cronExpression = source?.cronExpression ?? '0 0 9 * * ?';
    form.fixedIntervalSeconds = Math.round(
      ((source?.scheduleMode === 'FIXED_DELAY'
        ? source?.fixedDelayMs
        : source?.fixedRateMs) ?? 3_600_000) / 1000,
    );
    form.zoneId = source?.zoneId ?? 'Asia/Shanghai';
    form.misfirePolicy = source?.misfirePolicy ?? 'DO_NOTHING';
    form.concurrencyPolicy = source?.concurrencyPolicy ?? 'SKIP';
    form.sessionPolicy = source?.sessionPolicy ?? 'SAME_DAY';
    form.runTimeoutMinutes = Math.round((source?.runTimeoutMs ?? 1_800_000) / 60_000);
  },
  { immediate: true },
);

const payload = computed(() => toSchedulePayload(form));

async function validate() {
  validating.value = true;
  error.value = '';
  try {
    validation.value = await validateSchedule(payload.value);
    if (!validation.value.valid) {
      error.value = validation.value.violations.join('；');
    }
  } catch (e) {
    error.value = messageOf(e);
  } finally {
    validating.value = false;
  }
}

async function save(enableAfterCreate: boolean) {
  if (!form.displayName.trim() || !form.agentName) {
    error.value = '请填写任务名称并选择 Agent';
    return;
  }
  if (form.inputMode === 'PROMPT' && !form.promptKey) {
    error.value = '请选择 Prompt';
    return;
  }
  if (form.inputMode === 'TEXT' && !form.taskText.trim()) {
    error.value = '请填写任务指令';
    return;
  }
  saving.value = true;
  error.value = '';
  try {
    let saved = props.schedule
      ? await updateSchedule(props.schedule.scheduleKey, payload.value)
      : await createSchedule(payload.value);
    if (!props.schedule && enableAfterCreate) {
      saved = await enableSchedule(saved.scheduleKey);
    }
    ElMessage.success(enableAfterCreate && !props.schedule ? '定时任务已创建并启用' : '定时任务已保存');
    emit('saved', saved);
    emit('update:modelValue', false);
  } catch (e) {
    error.value = messageOf(e);
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <el-drawer
    :model-value="modelValue"
    :title="isEdit ? '编辑定时任务' : '新建定时任务'"
    size="min(720px, 92vw)"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div v-if="error" class="form-error" role="alert" tabindex="-1">
      {{ error }}
    </div>

    <el-form label-position="top" class="schedule-form">
      <div class="form-grid">
        <el-form-item label="任务名称" required>
          <el-input v-model="form.displayName" maxlength="128" show-word-limit />
        </el-form-item>
        <el-form-item label="执行 Agent" required>
          <el-select v-model="form.agentName" filterable class="full">
            <el-option
              v-for="agent in agents"
              :key="agent.agentName"
              :label="`${agent.displayName}（${agent.agentName}）`"
              :value="agent.agentName"
            />
          </el-select>
        </el-form-item>
      </div>

      <el-form-item label="说明">
        <el-input v-model="form.description" type="textarea" :rows="2" maxlength="512" />
      </el-form-item>

      <el-form-item label="任务输入">
        <el-radio-group v-model="form.inputMode">
          <el-radio-button value="TEXT">直接填写指令</el-radio-button>
          <el-radio-button value="PROMPT">引用 Prompt</el-radio-button>
        </el-radio-group>
      </el-form-item>
      <el-form-item v-if="form.inputMode === 'TEXT'" label="任务指令" required>
        <el-input
          v-model="form.taskText"
          type="textarea"
          :rows="5"
          placeholder="例如：整理昨天的风险预警数据并生成日报"
        />
      </el-form-item>
      <el-form-item v-else label="Prompt" required>
        <el-select v-model="form.promptKey" filterable class="full">
          <el-option
            v-for="prompt in prompts"
            :key="prompt.promptKey"
            :label="prompt.displayName || prompt.promptKey"
            :value="prompt.promptKey"
          />
        </el-select>
      </el-form-item>

      <el-divider content-position="left">触发规则</el-divider>
      <div class="form-grid">
        <el-form-item label="调度方式">
          <el-select v-model="form.scheduleMode" class="full">
            <el-option label="Cron" value="CRON" />
            <el-option label="固定频率" value="FIXED_RATE" />
            <el-option label="固定延迟" value="FIXED_DELAY" />
          </el-select>
        </el-form-item>
        <el-form-item label="时区">
          <el-select v-model="form.zoneId" class="full">
            <el-option label="Asia/Shanghai" value="Asia/Shanghai" />
          </el-select>
        </el-form-item>
      </div>
      <el-form-item v-if="form.scheduleMode === 'CRON'" label="Quartz Cron" required>
        <el-input v-model="form.cronExpression" class="mono" placeholder="0 0 9 * * ?" />
        <div class="hint">6 段 Quartz Cron；每天 9 点为 <span class="mono">0 0 9 * * ?</span></div>
      </el-form-item>
      <el-form-item v-else label="间隔（秒）" required>
        <el-input-number v-model="form.fixedIntervalSeconds" :min="60" :step="60" />
      </el-form-item>

      <div class="form-grid">
        <el-form-item label="错过的触发">
          <el-select v-model="form.misfirePolicy" class="full">
            <el-option label="不补跑" value="DO_NOTHING" />
            <el-option label="补跑一次" value="FIRE_ONCE" />
          </el-select>
        </el-form-item>
        <el-form-item label="并发策略">
          <el-select v-model="form.concurrencyPolicy" class="full">
            <el-option label="上一次未结束时跳过" value="SKIP" />
            <el-option label="允许并行" value="PARALLEL" />
          </el-select>
        </el-form-item>
      </div>
      <div class="form-grid">
        <el-form-item label="会话策略">
          <el-select v-model="form.sessionPolicy" class="full">
            <el-option label="同一天共享上下文" value="SAME_DAY" />
            <el-option label="每次独立" value="PER_RUN" />
            <el-option label="始终同一会话" value="STABLE" />
          </el-select>
        </el-form-item>
        <el-form-item label="单次超时（分钟）">
          <el-input-number v-model="form.runTimeoutMinutes" :min="1" :max="360" />
        </el-form-item>
      </div>

      <div class="validation-panel">
        <div class="validation-head">
          <span>触发预览</span>
          <el-button :loading="validating" @click="validate">校验并预览</el-button>
        </div>
        <template v-if="validation">
          <el-alert
            v-if="!validation.valid"
            type="error"
            :closable="false"
            show-icon
            :title="validation.violations.join('；')"
          />
          <ol v-else class="preview-list">
            <li v-for="time in validation.nextFireTimesMs" :key="time">
              {{ new Date(time).toLocaleString('zh-CN', { hour12: false }) }}
            </li>
          </ol>
        </template>
        <span v-else class="muted">保存前可校验 Cron，并查看未来 5 次触发时间。</span>
      </div>
    </el-form>

    <template #footer>
      <el-button @click="emit('update:modelValue', false)">取消</el-button>
      <el-button :loading="saving" @click="save(false)">保存</el-button>
      <el-button
        v-if="!isEdit"
        type="primary"
        :loading="saving"
        @click="save(true)"
      >
        保存并启用
      </el-button>
    </template>
  </el-drawer>
</template>

<style scoped>
.schedule-form :deep(.el-select),
.full {
  width: 100%;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0 16px;
}
.form-error {
  margin-bottom: 14px;
  padding: 10px 12px;
  border: 1px solid var(--red-line);
  border-radius: 8px;
  background: var(--red-bg);
  color: var(--red);
}
.validation-panel {
  padding: 14px;
  border: 1px solid var(--bd);
  border-radius: 10px;
  background: var(--panel-soft);
}
.validation-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-bottom: 10px;
  font-weight: 600;
}
.preview-list {
  margin: 0;
  padding-left: 20px;
  font-family: var(--mono);
  line-height: 1.8;
}
.hint {
  margin-top: 4px;
  color: var(--t3);
  font-size: 12px;
}
@media (max-width: 760px) {
  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
