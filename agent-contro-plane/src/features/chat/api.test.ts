import { describe, expect, it, vi } from 'vitest';

const streamHarness = vi.hoisted(() => ({
  read: vi.fn(),
  cancel: vi.fn(async () => undefined),
}));

vi.mock('@/lib/apiClient', () => ({
  buildUrl: (path: string) => path,
  apiJson: vi.fn(),
  apiResponse: vi.fn(async () => ({
    body: {
      getReader: () => streamHarness,
    },
  })),
}));

import { apiResponse } from '@/lib/apiClient';
import { fileNameFromDisposition, streamChat, streamRun } from './api';

describe('streamChat', () => {
  it('优先解析 RFC 5987 中文文件名', () => {
    expect(fileNameFromDisposition(
      `attachment; filename="fallback.csv"; filename*=UTF-8''%E6%B8%85%E5%8D%95.csv`,
      'default.csv',
    )).toBe('清单.csv');
  });

  it('收到 done 后立即结束读取，不等待 SSE 连接关闭', async () => {
    const encoder = new TextEncoder();
    streamHarness.cancel.mockClear();
    streamHarness.read.mockReset();
    streamHarness.read
      .mockResolvedValueOnce({
        done: false,
        value: encoder.encode('data: {"type":"done","data":{"status":"DONE"}}\n\n'),
      })
      // 模拟服务端 / 代理没有及时关闭连接。
      .mockImplementationOnce(() => new Promise(() => undefined));
    const frames: string[] = [];

    await streamChat(
      'demo',
      'hello',
      [],
      'session',
      'admin',
      (frame) => frames.push(frame.type),
    );

    expect(frames).toEqual(['done']);
    expect(streamHarness.cancel).toHaveBeenCalledTimes(1);
  });

  it('文本、多个图片和文档一起编码到 parts', async () => {
    const encoder = new TextEncoder();
    streamHarness.read.mockReset();
    streamHarness.read.mockResolvedValueOnce({
      done: false,
      value: encoder.encode('data: {"type":"done","data":{"status":"DONE"}}\n\n'),
    });

    await streamChat(
      'demo',
      '分析这些附件',
      [
        {
          id: 'image-1', type: 'IMAGE', name: 'a.png', mimeType: 'image/png',
          sizeBytes: 3, data: 'AAAA',
        },
        {
          id: 'image-2', type: 'IMAGE', name: 'b.jpg', mimeType: 'image/jpeg',
          sizeBytes: 3, data: 'BBBB',
        },
        {
          id: 'doc-1', type: 'DOCUMENT', name: 'a.pdf', mimeType: 'application/pdf',
          sizeBytes: 3, data: 'BBBB',
        },
        {
          id: 'doc-2', type: 'DOCUMENT', name: 'b.txt', mimeType: 'text/plain',
          sizeBytes: 3, data: 'CCCC',
        },
      ],
      'session',
      'admin',
      () => undefined,
    );

    const init = vi.mocked(apiResponse).mock.calls.at(-1)?.[1];
    const body = JSON.parse(String(init?.body)) as {
      message: string;
      parts: Array<{ type: string; name: string }>;
    };
    expect(body.message).toBe('分析这些附件');
    expect(body.parts.map((part) => [part.type, part.name])).toEqual([
      ['IMAGE', 'a.png'],
      ['IMAGE', 'b.jpg'],
      ['DOCUMENT', 'a.pdf'],
      ['DOCUMENT', 'b.txt'],
    ]);
  });

  it('streamRun 按 runId 重新订阅已有后台执行', async () => {
    const encoder = new TextEncoder();
    streamHarness.read.mockReset();
    streamHarness.read.mockResolvedValueOnce({
      done: false,
      value: encoder.encode('data: {"type":"done","data":{"status":"DONE"}}\n\n'),
    });
    const frames: string[] = [];

    await streamRun('demo', 'run/1', (frame) => frames.push(frame.type));

    const [url, init] = vi.mocked(apiResponse).mock.calls.at(-1) ?? [];
    expect(url).toBe('/api/agents/demo/runs/run%2F1/stream');
    expect(init?.method).toBe('GET');
    expect(frames).toEqual(['done']);
  });
});
