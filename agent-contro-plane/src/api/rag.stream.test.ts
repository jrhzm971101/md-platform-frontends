import { afterEach, describe, expect, it, vi } from 'vitest';
import { streamRagAnswer, type RagStreamFrame } from './rag';

function sse(type: string, data: Record<string, unknown>): string {
  return `event: ${type}\ndata: ${JSON.stringify({ type, data })}\n\n`;
}

describe('RAG SSE', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('按到达顺序还原资源、增量文本和完整结果', async () => {
    const encoder = new TextEncoder();
    const payload = [
      sse('run', { queryId: 'q-1', mode: 'MODEL', sessionId: null }),
      sse('resource', {
        resourceId: 'res-1',
        modality: 'IMAGE',
        mimeType: 'image/png',
        fileName: '流程.png',
        previewUrl: 'https://tos.example/image',
        status: 'READY',
      }),
      sse('delta', { text: '第一段' }),
      sse('delta', { text: '第二段' }),
      sse('result', { response: { queryId: 'q-1', answer: '第一段第二段' } }),
      sse('done', { status: 'DONE', elapsedMs: 12 }),
    ].join('');
    const chunks = [payload.slice(0, 37), payload.slice(37, 121), payload.slice(121)];
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        chunks.forEach((chunk) => controller.enqueue(encoder.encode(chunk)));
        controller.close();
      },
    });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(body, {
      status: 200,
      headers: { 'Content-Type': 'text/event-stream' },
    })));

    const frames: RagStreamFrame[] = [];
    await streamRagAnswer({
      query: '流程是什么',
      mode: 'MODEL',
      modelRef: 'model-a',
      limit: 8,
    }, (frame) => frames.push(frame));

    expect(frames.map((frame) => frame.type)).toEqual([
      'run', 'resource', 'delta', 'delta', 'result', 'done',
    ]);
    expect(frames[1].data.previewUrl).toBe('https://tos.example/image');
    expect(frames.filter((frame) => frame.type === 'delta')
      .map((frame) => frame.data.text).join('')).toBe('第一段第二段');
  });
});
