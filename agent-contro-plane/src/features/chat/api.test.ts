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

import { streamChat } from './api';

describe('streamChat', () => {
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
      'session',
      'admin',
      (frame) => frames.push(frame.type),
    );

    expect(frames).toEqual(['done']);
    expect(streamHarness.cancel).toHaveBeenCalledTimes(1);
  });
});
