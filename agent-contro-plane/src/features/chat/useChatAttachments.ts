import { ref, watch, type Ref } from 'vue';
import { userFacingErrorMessage } from '@/lib/userFacingError';
import type { ChatAttachment, ChatAttachmentType } from './model';

const MAX_ATTACHMENTS = 8;
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const MAX_TOTAL_ATTACHMENT_BYTES = 30 * 1024 * 1024;
const DOCUMENT_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx',
  'txt', 'md', 'csv', 'json', 'yaml', 'yml',
]);
const MIME_BY_EXTENSION: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  txt: 'text/plain',
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  yaml: 'text/yaml',
  yml: 'text/yaml',
};

function fileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}

function attachmentType(file: File, mimeType: string): ChatAttachmentType | null {
  if (mimeType.startsWith('image/')) return 'IMAGE';
  return DOCUMENT_EXTENSIONS.has(fileExtension(file.name)) ? 'DOCUMENT' : null;
}

function readFileBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('读取文件失败'));
    reader.readAsDataURL(file);
  });
}

export function useChatAttachments(sending: Ref<boolean>, agentId: Ref<string>) {
  const pendingAttachments = ref<ChatAttachment[]>([]);
  const preparingAttachments = ref(false);
  const attachmentError = ref('');

  async function addFiles(files: File[]): Promise<void> {
    if (sending.value || preparingAttachments.value) return;
    attachmentError.value = '';
    preparingAttachments.value = true;
    try {
      for (const file of files) {
        if (pendingAttachments.value.length >= MAX_ATTACHMENTS) {
          attachmentError.value = `最多添加 ${MAX_ATTACHMENTS} 个附件`;
          break;
        }
        const mimeType = file.type
          || MIME_BY_EXTENSION[fileExtension(file.name)]
          || '';
        const type = attachmentType(file, mimeType);
        if (!type) {
          attachmentError.value = `不支持的文件类型：${file.name}`;
          continue;
        }
        const limit = type === 'IMAGE' ? MAX_IMAGE_BYTES : MAX_DOCUMENT_BYTES;
        if (file.size > limit) {
          attachmentError.value = `${file.name} 超过 ${limit / 1024 / 1024}MB`;
          continue;
        }
        const currentTotal = pendingAttachments.value.reduce(
          (sum, item) => sum + item.sizeBytes,
          0,
        );
        if (currentTotal + file.size > MAX_TOTAL_ATTACHMENT_BYTES) {
          attachmentError.value = '附件总大小不能超过 30MB';
          break;
        }
        pendingAttachments.value.push({
          id: crypto.randomUUID?.() ?? `att-${Date.now()}-${Math.random().toString(16).slice(2)}`,
          type,
          name: file.name,
          mimeType,
          sizeBytes: file.size,
          data: await readFileBase64(file),
        });
      }
    } catch (error) {
      attachmentError.value = userFacingErrorMessage(error);
    } finally {
      preparingAttachments.value = false;
    }
  }

  function removeAttachment(id: string): void {
    pendingAttachments.value = pendingAttachments.value.filter((item) => item.id !== id);
    attachmentError.value = '';
  }

  function attachmentHref(attachment: ChatAttachment): string {
    if (attachment.url) return attachment.url;
    if (attachment.data) return `data:${attachment.mimeType};base64,${attachment.data}`;
    return '';
  }

  function resetAttachments(): void {
    pendingAttachments.value = [];
    preparingAttachments.value = false;
    attachmentError.value = '';
  }

  watch(agentId, resetAttachments);

  return {
    pendingAttachments,
    preparingAttachments,
    attachmentError,
    addFiles,
    removeAttachment,
    attachmentHref,
  };
}
