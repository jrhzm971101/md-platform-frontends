<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import FieldLabel from '@/components/ui/FieldLabel.vue';

type JsonObject = Record<string, unknown>;

const props = defineProps<{
  modelValue: boolean;
  truncateArgs: JsonObject | null;
  prune: JsonObject | null;
}>();

const emit = defineEmits<{
  'update:modelValue': [value: boolean];
  save: [
    value: {
      truncateArgs: JsonObject | null;
      prune: JsonObject | null;
    },
  ];
}>();

interface FormState {
  truncateTriggerMessages: number | null;
  truncateTriggerTokens: number | null;
  truncateKeepMessages: number | null;
  truncateKeepTokens: number | null;
  truncateMaxArgLength: number | null;
  truncationText: string;
  protectTokens: number | null;
  minimumTokens: number | null;
  maxOutputChars: number | null;
  excludedTools: string[];
}

const form = reactive<FormState>(blankForm());
const base = reactive<{
  truncateArgs: JsonObject;
  prune: JsonObject;
}>({ truncateArgs: {}, prune: {} });

const visible = computed({
  get: () => props.modelValue,
  set: (value: boolean) => emit('update:modelValue', value),
});

watch(
  () => props.modelValue,
  (open) => {
    if (!open) return;
    Object.assign(form, blankForm());
    base.truncateArgs = { ...(props.truncateArgs ?? {}) };
    base.prune = { ...(props.prune ?? {}) };
    fillForm(form, base.truncateArgs, base.prune);
  },
  { immediate: true },
);

function blankForm(): FormState {
  return {
    truncateTriggerMessages: null,
    truncateTriggerTokens: null,
    truncateKeepMessages: null,
    truncateKeepTokens: null,
    truncateMaxArgLength: null,
    truncationText: '',
    protectTokens: null,
    minimumTokens: null,
    maxOutputChars: null,
    excludedTools: [],
  };
}

function fillForm(
  target: FormState,
  truncate: JsonObject,
  prune: JsonObject,
): void {
  target.truncateTriggerMessages = numberValue(truncate.triggerMessages);
  target.truncateTriggerTokens = numberValue(truncate.triggerTokens);
  target.truncateKeepMessages = numberValue(truncate.keepMessages);
  target.truncateKeepTokens = numberValue(truncate.keepTokens);
  target.truncateMaxArgLength = numberValue(truncate.maxArgLength);
  target.truncationText = stringValue(truncate.truncationText);
  target.protectTokens = numberValue(prune.protectTokens);
  target.minimumTokens = numberValue(prune.minimumTokens);
  target.maxOutputChars = numberValue(prune.maxOutputChars);
  target.excludedTools = stringList(prune.excludedTools);
}

function numberValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function withOptional(
  source: JsonObject,
  values: Record<string, number | string | string[] | null>,
): JsonObject | null {
  const result = { ...source };
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === '' || (Array.isArray(value) && value.length === 0)) {
      delete result[key];
    } else {
      result[key] = value;
    }
  }
  return Object.keys(result).length ? result : null;
}

function submit() {
  const truncateArgs = withOptional(base.truncateArgs, {
    triggerMessages: form.truncateTriggerMessages,
    triggerTokens: form.truncateTriggerTokens,
    keepMessages: form.truncateKeepMessages,
    keepTokens: form.truncateKeepTokens,
    maxArgLength: form.truncateMaxArgLength,
    truncationText: form.truncationText.trim(),
  });
  const prune = withOptional(base.prune, {
    protectTokens: form.protectTokens,
    minimumTokens: form.minimumTokens,
    maxOutputChars: form.maxOutputChars,
    excludedTools: form.excludedTools,
  });
  emit('save', { truncateArgs, prune });
  visible.value = false;
}

function clearAll() {
  emit('save', { truncateArgs: null, prune: null });
  visible.value = false;
}
</script>

<template>
  <el-dialog v-model="visible" title="高级上下文规则" width="760px" append-to-body>
    <div class="stack">
      <section class="section">
        <h4>参数与结果裁剪</h4>
        <div class="f3">
          <el-form-item>
            <template #label>
              <FieldLabel
                label="触发消息数"
                help="历史消息达到该数量时，开始裁剪工具参数和过大的结果。"
              />
            </template>
            <el-input-number v-model="form.truncateTriggerMessages" :min="1" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="触发上下文量"
                help="上下文规模达到该值时开始裁剪工具参数和过大的结果。"
              />
            </template>
            <el-input-number v-model="form.truncateTriggerTokens" :min="1" :step="1000" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="最大参数长度"
                help="单个工具调用参数允许保留的最大字符数，超出部分会被截断。"
              />
            </template>
            <el-input-number v-model="form.truncateMaxArgLength" :min="1" :step="1000" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="保留消息数"
                help="裁剪后至少保留的最近历史消息数量。"
              />
            </template>
            <el-input-number v-model="form.truncateKeepMessages" :min="1" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="保留上下文量"
                help="裁剪后至少保留的最近历史消息上下文规模。"
              />
            </template>
            <el-input-number v-model="form.truncateKeepTokens" :min="1" :step="1000" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="截断提示文本"
                help="插入到被截断内容中的提示，让模型知道原始内容并未完整提供。"
              />
            </template>
            <el-input v-model="form.truncationText" placeholder="例如 [内容已截断]" />
          </el-form-item>
        </div>
      </section>

      <section class="section">
        <h4>历史消息清理</h4>
        <div class="f3">
          <el-form-item>
            <template #label>
              <FieldLabel
                label="保护上下文量"
                help="清理历史消息时始终保留的最近上下文规模。"
              />
            </template>
            <el-input-number v-model="form.protectTokens" :min="1" :step="1000" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="最小删除上下文量"
                help="一次清理至少释放的上下文规模；过小的清理收益不足时会跳过。"
              />
            </template>
            <el-input-number v-model="form.minimumTokens" :min="1" :step="1000" />
          </el-form-item>
          <el-form-item>
            <template #label>
              <FieldLabel
                label="最大输出字符"
                help="历史工具结果用于清理判断时保留的最大字符数。"
              />
            </template>
            <el-input-number v-model="form.maxOutputChars" :min="1" :step="1000" />
          </el-form-item>
        </div>
        <el-form-item>
          <template #label>
            <FieldLabel
              label="不参与清理的工具"
              help="这些工具的历史结果始终保留，不参与自动清理。"
            />
          </template>
          <el-select
            v-model="form.excludedTools"
            multiple
            collapse-tags
            :max-collapse-tags="0"
            collapse-tags-tooltip
            filterable
            allow-create
            default-first-option
            placeholder="输入工具名后回车"
            style="width: 100%"
          />
        </el-form-item>
      </section>

    </div>

    <template #footer>
      <div class="row">
        <el-button type="danger" plain @click="clearAll">清除全部高级规则</el-button>
        <span class="spacer" />
        <el-button @click="visible = false">取消</el-button>
        <el-button type="primary" @click="submit">应用</el-button>
      </div>
    </template>
  </el-dialog>
</template>

<style scoped>
.stack {
  display: grid;
  gap: 18px;
}
.section {
  padding: 16px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel-soft);
}
h4 {
  margin: 0 0 14px;
  font-size: 13px;
}
.f2,
.f3 {
  display: grid;
  gap: 12px;
}
.f2 {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.f3 {
  grid-template-columns: repeat(3, minmax(0, 1fr));
}
.row {
  display: flex;
  align-items: center;
}
.spacer {
  flex: 1;
}
@media (max-width: 760px) {
  .f2,
  .f3 {
    grid-template-columns: 1fr;
  }
}
</style>
