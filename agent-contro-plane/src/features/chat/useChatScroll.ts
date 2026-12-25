import { computed, nextTick, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue';
import type { ChatConfirmation, ChatTurn } from './model';

const STICK_THRESHOLD = 80;

interface ChatScrollOptions {
  scroller: Ref<HTMLElement | null>;
  turns: ComputedRef<ChatTurn[]>;
  hasThread: ComputedRef<boolean>;
  lastTurn: ComputedRef<ChatTurn | undefined>;
  userTurns: ComputedRef<ChatTurn[]>;
  agentId: Ref<string>;
  sessionId: Ref<string>;
  loadingHistory: Ref<boolean>;
  pendingConfirmation: ComputedRef<ChatConfirmation | null>;
  loadEarlier: () => Promise<void>;
}

export function useChatScroll(options: ChatScrollOptions) {
  const {
    scroller,
    turns,
    hasThread,
    lastTurn,
    userTurns,
    agentId,
    sessionId,
    loadingHistory,
    pendingConfirmation,
    loadEarlier,
  } = options;

  const activeRailTurnId = ref('');
  const hoveredRailTurnId = ref('');
  const hoveredRailTurn = computed(() =>
    userTurns.value.find((turn) => turn.id === hoveredRailTurnId.value) ?? null,
  );
  const stickToBottom = ref(true);
  const showJumpToBottom = computed(() =>
    hasThread.value && !stickToBottom.value,
  );

  let scrollFollowFrame = 0;

  function syncActiveRailTurn(): void {
    const list = userTurns.value;
    if (list.length === 0) {
      activeRailTurnId.value = '';
      return;
    }
    const el = scroller.value;
    if (!el || el.clientHeight <= 0) {
      activeRailTurnId.value = list[list.length - 1].id;
      return;
    }
    const anchor = el.getBoundingClientRect().top + el.clientHeight * 0.4;
    let active = list[0].id;
    for (const turn of list) {
      const node = document.getElementById(`msg-${turn.id}`);
      if (!node) continue;
      if (node.getBoundingClientRect().top <= anchor) active = turn.id;
      else break;
    }
    activeRailTurnId.value = active;
  }

  function onStreamScroll(): void {
    const el = scroller.value;
    if (!el) return;
    stickToBottom.value =
      el.scrollHeight - el.scrollTop - el.clientHeight <= STICK_THRESHOLD;
    syncActiveRailTurn();
  }

  function followBottom(smooth = false): void {
    stickToBottom.value = true;
    activeRailTurnId.value = userTurns.value[userTurns.value.length - 1]?.id ?? '';
    const el = scroller.value;
    if (!el) return;
    const top = el.scrollHeight;
    const reduceMotion = typeof window.matchMedia === 'function'
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (smooth && !reduceMotion && typeof el.scrollTo === 'function') {
      el.scrollTo({ top, behavior: 'smooth' });
    } else {
      el.scrollTop = top;
    }
  }

  function scheduleFollowBottom(): void {
    if (scrollFollowFrame || typeof window.requestAnimationFrame !== 'function') return;
    scrollFollowFrame = window.requestAnimationFrame(() => {
      scrollFollowFrame = 0;
      if (!stickToBottom.value) return;
      const el = scroller.value;
      if (!el) return;
      const overflow = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (overflow > 0) el.scrollTop += overflow;
      syncActiveRailTurn();
    });
  }

  function jumpToLatest(): void {
    followBottom(true);
  }

  onBeforeUnmount(() => {
    if (scrollFollowFrame) {
      window.cancelAnimationFrame(scrollFollowFrame);
      scrollFollowFrame = 0;
    }
  });

  async function loadEarlierMessages(): Promise<void> {
    const el = scroller.value;
    const previousHeight = el?.scrollHeight ?? 0;
    const previousTop = el?.scrollTop ?? 0;
    stickToBottom.value = false;
    await loadEarlier();
    await nextTick();
    if (el && !stickToBottom.value) {
      el.scrollTop = Math.max(0, el.scrollHeight - previousHeight + previousTop);
    }
  }

  watch(pendingConfirmation, (value) => {
    if (!value) return;
    stickToBottom.value = true;
    void nextTick(followBottom);
  });

  watch(
    () => [
      turns.value.length,
      lastTurn.value?.text.length ?? 0,
      lastTurn.value?.thinking.length ?? 0,
      lastTurn.value?.activity ?? '',
      lastTurn.value?.executionSteps?.length ?? 0,
      lastTurn.value?.executionSteps?.at(-1)?.details.length ?? 0,
      lastTurn.value?.executionSteps?.at(-1)?.activity ?? '',
    ] as const,
    () => { void nextTick(scheduleFollowBottom); },
  );

  watch(agentId, () => {
    stickToBottom.value = true;
    void nextTick(scheduleFollowBottom);
  });

  watch(
    [sessionId, loadingHistory],
    ([session, loading], [previousSession, previousLoading]) => {
      if (session === previousSession && !(previousLoading && !loading)) return;
      stickToBottom.value = true;
      void nextTick(() => {
        followBottom();
        scheduleFollowBottom();
        syncActiveRailTurn();
      });
    },
  );

  return {
    activeRailTurnId,
    hoveredRailTurnId,
    hoveredRailTurn,
    stickToBottom,
    showJumpToBottom,
    onStreamScroll,
    followBottom,
    scheduleFollowBottom,
    jumpToLatest,
    loadEarlierMessages,
  };
}
