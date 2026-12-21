/*
 * 入库任务的历史错误记录里可能保存过 PDFBox / OCR 的英文异常。
 * 新任务已经由后端输出中文原因，这里主要兜底旧数据，保证状态列不出现英文堆栈摘要。
 */

const FRIENDLY_PATTERNS: Array<[RegExp, string]> = [
  [
    /outofmemory|java heap space|cannot allocate memory/i,
    '文件结构较复杂或页面过大，当前环境无法解析，请联系管理员',
  ],
  [
    /password|encrypted|加密/i,
    '文件已加密，请上传未加密版本后重试',
  ],
  [
    /malformed input|unmappable characters|invalid pdf|expected xref|pdfbox|failed to parse/i,
    '无法读取该文件，请确认文件未损坏、未加密且格式受支持',
  ],
  [
    /timed out|timeout|deadline exceeded/i,
    '文档处理超时，请稍后重试',
  ],
  [
    /connection refused|connection reset|unknownhost|failed to resolve|\btos\b/i,
    '读取文件失败，请稍后重试',
  ],
];

export function friendlyIngestionTaskError(task: {
  errorMessage?: string | null;
  message?: string | null;
}): string {
  const raw = (task.errorMessage || task.message || '').trim();
  if (!raw) return '文档处理失败，请重新上传后再试';
  for (const [pattern, friendly] of FRIENDLY_PATTERNS) {
    if (pattern.test(raw)) return friendly;
  }
  // 后端新文案都是中文；纯英文且不在已知规则里的内容不能直接展示。
  if (/[\u3400-\u9fff]/.test(raw)) return raw;
  return '文档处理失败，请重新上传后再试；如问题持续，请联系管理员';
}
