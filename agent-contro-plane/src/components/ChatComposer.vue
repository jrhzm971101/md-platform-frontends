<script setup lang="ts">
/*
 * 对话输入框 —— 首屏（居中、放大）与对话中（贴底、单行起）两个位置共用同一份。
 *
 * 为什么抽成组件而不是在页面上写两遍：光标行为、IME 组词判断、
 * Enter / Shift+Enter 的分支必须完全一致。写两遍迟早有一边漏改，
 * 而最容易漏的正是 isComposing 那一条（不判它，中文输入法打拼音时按回车会把半截词发出去）。
 */
import { computed, ref } from 'vue';
import type { ChatAttachment } from '@/features/chat/model';

const props = withDefaults(
  defineProps<{
    modelValue: string;
    /** 正在等回答：输入框与按钮一起锁住。 */
    sending: boolean;
    /** 已提交停止请求，等待后端确认。 */
    stopping?: boolean;
    /** 现在能不能发（有内容 + 选了 agent + 没在等）。 */
    sendable: boolean;
    /** lg = 首屏那个大的；sm = 对话中贴底那个。 */
    size?: 'lg' | 'sm';
    /** 等待随本条消息一起发送的图片和文档。 */
    attachments?: ChatAttachment[];
    /** 正在读取所选文件。 */
    preparing?: boolean;
  }>(),
  {
    size: 'sm',
    stopping: false,
    attachments: () => [],
    preparing: false,
  },
);

const emit = defineEmits<{
  'update:modelValue': [value: string];
  'add-files': [files: File[]];
  'remove-attachment': [id: string];
  submit: [];
  stop: [];
}>();

const fileInput = ref<HTMLInputElement | null>(null);

// 首屏多给两行：空页面上一个只有一行的输入框会显得整个页面没准备好
const minRows = computed(() => (props.size === 'lg' ? 3 : 1));

function pickFiles(): void {
  fileInput.value?.click();
}

function onFilesSelected(event: Event): void {
  const input = event.target as HTMLInputElement;
  const files = Array.from(input.files ?? []);
  if (files.length) emit('add-files', files);
  input.value = '';
}

function pastedImages(event: ClipboardEvent): File[] {
  const transfer = event.clipboardData;
  if (!transfer) return [];

  const fromItems = Array.from(transfer.items ?? [])
    .filter((item) => item.kind === 'file' && item.type.startsWith('image/'))
    .map((item) => item.getAsFile())
    .filter((file): file is File => file !== null);
  const files = fromItems.length
    ? fromItems
    : Array.from(transfer.files ?? []).filter((file) => file.type.startsWith('image/'));
  const stamp = Date.now();

  return files.map((file, index) => {
    if (file.name.trim()) return file;
    const subtype = file.type.split('/')[1]?.split('+')[0] || 'png';
    return new File(
      [file],
      `pasted-image-${stamp}-${index + 1}.${subtype}`,
      { type: file.type, lastModified: file.lastModified },
    );
  });
}

function onPaste(event: ClipboardEvent): void {
  if (props.sending || props.preparing) return;
  const files = pastedImages(event);
  if (!files.length) return;
  event.preventDefault();
  emit('add-files', files);
}

function onKeydown(event: KeyboardEvent): void {
  // 组词中的回车是"确认候选词"，不是发送
  if (event.isComposing) return;
  if (event.key !== 'Enter' || event.shiftKey) return;
  event.preventDefault();
  emit('submit');
}
</script>

<template>
  <div class="cp" :class="`cp--${size}`">
    <div v-if="attachments.length" class="cp__attachments">
      <div
        v-for="attachment in attachments"
        :key="attachment.id"
        class="cp__attachment"
      >
        <img
          v-if="attachment.type === 'IMAGE'"
          class="cp__thumb"
          :src="`data:${attachment.mimeType};base64,${attachment.data}`"
          :alt="attachment.name"
        />
        <span v-else class="cp__doc">DOC</span>
        <span class="cp__attachment-name">{{ attachment.name }}</span>
        <button
          type="button"
          :aria-label="`移除附件 ${attachment.name}`"
          @click="emit('remove-attachment', attachment.id)"
        >×</button>
      </div>
    </div>
    <input
      ref="fileInput"
      class="cp__file"
      type="file"
      multiple
      accept="image/png,image/jpeg,image/gif,image/webp,application/pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.json,.yaml,.yml"
      @change="onFilesSelected"
    />
    <el-input
      :model-value="modelValue"
      type="textarea"
      resize="none"
      :autosize="{ minRows, maxRows: 8 }"
      placeholder="输入问题，支持直接粘贴图片"
      :disabled="sending"
      @update:model-value="emit('update:modelValue', $event)"
      @keydown="onKeydown"
      @paste="onPaste"
    />
    <div class="cp__row">
      <div class="cp__btns">
        <el-button :disabled="sending" :loading="preparing" @click="pickFiles">
          + 附件
        </el-button>
        <el-button v-if="sending" :disabled="stopping" @click="emit('stop')">
          {{ stopping ? '正在停止…' : '停止' }}
        </el-button>
        <el-button type="primary" :disabled="!sendable" @click="emit('submit')">发送</el-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 描边与圆角由 element.css 统一给（1px 内阴影），这里只调内边距 */
.cp :deep(.el-textarea__inner) {
  padding: 10px 12px;
  border-radius: var(--r-lg);
  line-height: 1.7;
}
/* 首屏那个大一号：字号与内边距一起抬，只抬一边会显得字浮在框里 */
.cp--lg :deep(.el-textarea__inner) {
  padding: 14px 16px;
  font-size: 15px;
  line-height: 1.75;
}
.cp__row {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-top: var(--s2);
}
.cp__file {
  display: none;
}
.cp__attachments {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 8px;
}
.cp__attachment {
  display: flex;
  align-items: center;
  gap: 6px;
  max-width: 240px;
  padding: 4px 6px;
  border: 1px solid var(--bd-soft);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
  font-size: 12px;
}
.cp__thumb {
  width: 26px;
  height: 26px;
  border-radius: 5px;
  object-fit: cover;
}
.cp__doc {
  display: grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: 5px;
  background: var(--panel-sunken);
  color: var(--t3);
  font: 9px/1 var(--mono);
}
.cp__attachment-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.cp__attachment button {
  border: 0;
  background: transparent;
  color: var(--t3);
  cursor: pointer;
  font-size: 15px;
  line-height: 1;
}
.cp__btns {
  display: flex;
  gap: var(--s2);
  margin-left: auto;
}
</style>
