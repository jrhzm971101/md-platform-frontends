/*
 * 轨迹事件订阅（组合式函数）。
 *
 * 与官方 frontend/src/features/operate/lib/useSessionEvents.ts 一一对应：
 * 同样的 generation 防竞态、同样的 pending 缓冲 + 前向补齐、同样的退避重连。
 * 差异只在 React → Vue 的写法上（useRef → ref，useEffect → watch/onUnmounted）。
 *
 * 唯一一处刻意偏离官方：首屏取「最早一页」而不是「最新一页」。
 * 官方那一页是会话流（越新的越靠下，打开时想看最新几条），本页是调用链树
 * （根挂在第一条事件上，缺了根整棵树就散成一堆孤儿）。取数方向见 refresh() 的注释。
 */
import { onBeforeUnmount, ref, shallowRef, watch, type Ref } from 'vue';
import { highestSequence, mergeContiguousEvents } from '@/features/conversation/eventCursor';
import { userFacingErrorMessage } from '@/lib/userFacingError';
import { fetchRunEvents, streamRunEvents } from './api';
import type { TraceEvent } from './model';

/** 首屏只加载最早一段，保证树根存在，但不把长任务一次拉满。 */
const INITIAL_PAGE_SIZE = 300;
/** 用户点“加载更多”时按游标再取一段；后端单页上限 1000，500 留一半余量。 */
const LOAD_MORE_PAGE = 500;
const STREAM_READY_DELAY_MS = 600;
/** SSE 高频帧先攒到这个小窗口再统一投影，避免每条事件都重建整棵树。 */
const STREAM_FLUSH_MS = 200;

function keyOf(event: TraceEvent, index: number): string {
  return event.id != null ? `id:${event.id}` : `seq:${event.seq ?? index}`;
}

/** 按 id/seq 去重合并，保证同一事件不会因为「历史 + 直播」各来一次而重复渲染。 */
export function mergeTraceEvents(older: TraceEvent[], newer: TraceEvent[]): TraceEvent[] {
  const seen = new Set<string>();
  return [...older, ...newer]
    .filter((event, index) => {
      const key = keyOf(event, index);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.seq - b.seq);
}

export interface UseRunEventsOptions {
  enabled?: Ref<boolean> | boolean;
  /** 是否启动 SSE 实时跟随；关闭时只走按需游标分页。 */
  streamEnabled?: Ref<boolean> | boolean;
}

export function useRunEvents(runId: Ref<string>, options: UseRunEventsOptions = {}) {
  const enabled = options.enabled ?? true;
  const isEnabled = () => (typeof enabled === 'boolean' ? enabled : enabled.value);
  const streamEnabled = options.streamEnabled ?? true;
  const isStreamEnabled = () =>
    (typeof streamEnabled === 'boolean' ? streamEnabled : streamEnabled.value);

  const events = shallowRef<TraceEvent[]>([]);
  const loading = ref(false);
  /** 补齐 / 继续加载进行中。与 loading 分开：首屏那次和后台补那次要能分别提示。 */
  const loadingMore = ref(false);
  /** 后面还有没拿回来的事件；用户可通过 loadMore 按游标继续取。 */
  const hasMore = ref(false);
  const streamReady = ref(false);
  const error = ref<string | null>(null);
  /** 404 / 405 是终态：同一个 runId 再怎么重试也不会变成有数据。 */
  const terminalError = ref(false);

  let cursor = 0;
  const bufferedLive = new Map<number, TraceEvent>();
  /** 正在跑的补齐（同一时刻只允许一个：并发拉同一段会互相打乱游标）。 */
  let pulling: Promise<void> | null = null;
  /** 补齐失败后的重试定时器（1s 一轮），页面卸载和换 runId 时必须清掉。 */
  let pullTimer: number | null = null;
  let generation = 0;
  let streamHandle: { close: () => void } | null = null;
  let streamTimer: number | null = null;
  const liveBatch: TraceEvent[] = [];
  let liveFlushTimer: number | null = null;

  function setEvents(updater: (current: TraceEvent[]) => TraceEvent[]) {
    events.value = updater(events.value);
  }

  function terminalStatus(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null || !('status' in cause)) return false;
    const status = (cause as { status?: unknown }).status;
    return status === 404 || status === 405;
  }

  /**
   * 首次加载 / 手动刷新：取**最早**一页。
   *
   * <p>为什么不是「最新一页」：本页消费的是调用链树，树的根是 run 的第一条事件
   * （path = 1）。先拿最新一页，根就不在窗口里 —— 递归投影时找不到父节点的节点
   * 会被顶成根，页面看起来「从中间某一轮开始展示」（真实案例：528 条事件的 run，
   * 首屏 100 条只覆盖 seq 429..528，树顶变成了第 61 轮）。
   * 取最早一页则保证根一定在，也保证 events 始终是 seq 1..N 的连续前缀。
   *
   * <p>{@code after: 0} 必须显式写：不带游标时后端给的是最新一页，
   * 「我要从头开始」这件事得说清楚，不能依赖默认值 —— 默认值一改，这里就静默错方向。
   *
   * <p>首屏这一页直接并集，不过 {@link mergeContiguousEvents}：连续性校验是给
   * 「中途插进来的增量」把关的，而首屏自带 run 的开头，上游没有缺口可言。
   * 真要有一页是空的（run 还没写进任何事件），游标保持 0，等直播把它填上。
   */
  async function refresh(): Promise<void> {
    const id = runId.value;
    if (!id || !isEnabled()) return;
    const current = generation;
    loading.value = events.value.length === 0;
    try {
      const result = await fetchRunEvents(id, { limit: INITIAL_PAGE_SIZE, after: 0 });
      if (current !== generation) return;
      const incoming = result.events ?? [];
      if (incoming.length > 0) {
        // 游标对齐到已见的最大 seq：后面补齐缺口时从这个号往后拉。
        cursor = Math.max(cursor, highestSequence(incoming, (event) => event.seq ?? 0));
        setEvents((existing) => mergeTraceEvents(existing, incoming));
      }
      hasMore.value = incoming.length >= INITIAL_PAGE_SIZE;
      error.value = null;
    } catch (cause) {
      if (current === generation) {
        terminalError.value = terminalStatus(cause);
        if (terminalError.value) streamReady.value = false;
        error.value = userFacingErrorMessage(cause);
      }
    } finally {
      if (current === generation) loading.value = false;
    }
  }

  /**
   * 按游标向后取一页。
   *
   * <p>长任务不再打开页面就自动补到 1 万条：首屏只取第一段，后续由用户点
   * “加载更多”推进。SSE 出现缺口时仍复用本方法补一页，避免树因缺号停止更新。
   */
  function pullForward(): Promise<void> {
    if (pulling) return pulling;
    if (terminalError.value) return Promise.resolve();
    const current = generation;
    const id = runId.value;
    pulling = (async () => {
      /** 补齐中途失败（网络抖动）时置位，隔 1s 重来一轮，避免页面永远停在半截。 */
      let retry = false;
      try {
        if (!id || !isEnabled()) return;
        loadingMore.value = true;
        const after = cursor;
        const result = await fetchRunEvents(id, { limit: LOAD_MORE_PAGE, after });
        if (current !== generation) return;
        const incoming = result.events ?? [];
        if (incoming.length === 0) {
          hasMore.value = false;
        } else {
          const merged = mergeContiguousEvents(cursor, bufferedLive, incoming, (event) => event.seq ?? 0);
          cursor = merged.cursor;
          if (merged.accepted.length > 0) {
            setEvents((existing) => mergeTraceEvents(existing, merged.accepted));
          }
          // 拿满一页 = 后面可能还有；不足一页 = 已到尾部。
          hasMore.value = incoming.length >= LOAD_MORE_PAGE;
          if (cursor === after) retry = bufferedLive.size > 0;
        }
        retry ||= bufferedLive.size > 0;
        error.value = null;
      } catch (cause) {
        if (current !== generation) return;
        error.value = userFacingErrorMessage(cause);
        terminalError.value = terminalStatus(cause);
        retry = !terminalError.value;
      } finally {
        if (current === generation) {
          pulling = null;
          loadingMore.value = false;
        }
      }
      if (retry && !terminalError.value && current === generation && pullTimer === null) {
        pullTimer = window.setTimeout(() => {
          pullTimer = null;
          void pullForward();
        }, 1_000);
      }
    })();
    return pulling;
  }

  /** 页面按钮入口：用户明确点击“加载更多”时，按当前游标再拉一页。 */
  async function loadMore(): Promise<void> {
    await pullForward();
  }

  function flushLiveBatch(): void {
    if (liveFlushTimer !== null) {
      window.clearTimeout(liveFlushTimer);
      liveFlushTimer = null;
    }
    if (liveBatch.length === 0) return;
    const batch = liveBatch.splice(0, liveBatch.length);
    const accepted: TraceEvent[] = [];
    for (const event of batch) {
      const seq = event.seq ?? 0;
      if (seq <= 0) {
        accepted.push(event);
        continue;
      }
      const merged = mergeContiguousEvents(cursor, bufferedLive, [event], (item) => item.seq ?? 0);
      cursor = merged.cursor;
      accepted.push(...merged.accepted);
    }
    if (accepted.length > 0) {
      setEvents((existing) => mergeTraceEvents(existing, accepted));
    }
    if (bufferedLive.size > 0 && hasMore.value) void pullForward();
    error.value = null;
  }

  function queueLiveEvent(event: TraceEvent): void {
    liveBatch.push(event);
    if (liveFlushTimer !== null) return;
    liveFlushTimer = window.setTimeout(() => {
      liveFlushTimer = null;
      flushLiveBatch();
    }, STREAM_FLUSH_MS);
  }

  function startStream(): void {
    if (streamHandle || terminalError.value) return;
    const id = runId.value;
    streamHandle = streamRunEvents(
      id,
      queueLiveEvent,
      (cause) => {
        terminalError.value = terminalStatus(cause);
        if (terminalError.value) streamReady.value = false;
        error.value = userFacingErrorMessage(cause);
      },
      { getAfter: () => cursor, onOpen: () => (error.value = null) },
    );
  }

  function stopStream(flushPending = true): void {
    if (flushPending) flushLiveBatch();
    if (liveFlushTimer !== null) {
      window.clearTimeout(liveFlushTimer);
      liveFlushTimer = null;
    }
    streamHandle?.close();
    streamHandle = null;
    if (streamTimer !== null) {
      window.clearTimeout(streamTimer);
      streamTimer = null;
    }
  }

  function scheduleStream(): void {
    if (streamTimer !== null || streamHandle || streamReady.value) return;
    if (!isEnabled() || !isStreamEnabled() || terminalError.value) return;
    // 历史数据先渲染，再挂直播，避免直播事件早于历史到达造成不必要的补洞。
    streamTimer = window.setTimeout(() => {
      streamTimer = null;
      if (!isEnabled() || !isStreamEnabled() || terminalError.value) return;
      streamReady.value = true;
    }, STREAM_READY_DELAY_MS);
  }

  function reset(): void {
    generation += 1;
    stopStream(false);
    liveBatch.length = 0;
    events.value = [];
    cursor = 0;
    bufferedLive.clear();
    pulling = null;
    if (pullTimer !== null) window.clearTimeout(pullTimer);
    pullTimer = null;
    streamReady.value = false;
    hasMore.value = false;
    loadingMore.value = false;
    error.value = null;
    terminalError.value = false;
  }

  watch(
    () => [runId.value, typeof enabled === 'boolean' ? enabled : enabled.value] as const,
    () => {
      reset();
      if (runId.value && isEnabled()) {
        // 首屏只取前 300 条；后续由用户点“加载更多”按游标推进，不再自动补满。
        // 实时流等首屏落地后再建立，避免直播事件早于历史到达造成不必要的补洞。
        void refresh().then(() => {
          if (runId.value && isEnabled() && !terminalError.value) scheduleStream();
        });
      }
    },
    { immediate: true },
  );

  watch(
    () => (typeof streamEnabled === 'boolean' ? streamEnabled : streamEnabled.value),
    () => {
      if (!isEnabled() || terminalError.value) return;
      if (isStreamEnabled()) {
        scheduleStream();
      } else {
        stopStream();
        streamReady.value = false;
      }
    },
  );

  watch(streamReady, (ready) => {
    if (ready && isStreamEnabled() && !terminalError.value) startStream();
    else stopStream();
  });

  onBeforeUnmount(() => {
    generation += 1;
    stopStream(false);
    liveBatch.length = 0;
    if (pullTimer !== null) window.clearTimeout(pullTimer);
    pullTimer = null;
  });

  return { events, loading, loadingMore, hasMore, streamReady, error, loadMore, refresh };
}
