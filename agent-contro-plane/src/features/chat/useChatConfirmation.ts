import { computed, onBeforeUnmount, ref, watch, type ComputedRef, type Ref } from 'vue';
import { isToolApprover } from '@/lib/auth';
import { claimConfirmation, releaseConfirmation } from './confirmationClaims';
import type { ChatConfirmation, ToolConfirmationDecision } from './model';

export type ConfirmationChoice = 'allow' | 'allow_tool' | 'deny';

interface ConfirmationOptions {
  pendingConfirmation: ComputedRef<ChatConfirmation | null>;
  chatActive: Ref<boolean>;
  confirm: (decisions: ToolConfirmationDecision[]) => Promise<void>;
  approveAsAdministrator: (decisions: ToolConfirmationDecision[]) => Promise<string>;
}

/** 对话页的本地工具确认弹窗状态；跨页接管由全局确认壳层兜底。 */
export function useChatConfirmation(options: ConfirmationOptions) {
  const { pendingConfirmation, chatActive, confirm, approveAsAdministrator } = options;
  const confirmationChoices = ref<Record<string, ConfirmationChoice | undefined>>({});
  const confirmationPromptHidden = ref(false);

  const confirmationAllDecided = computed(() =>
    Boolean(pendingConfirmation.value)
      && pendingConfirmation.value!.tools.every(
        (tool) => typeof confirmationChoices.value[tool.toolCallId] === 'string',
      ),
  );
  const confirmationNeedsAdmin = computed(
    () => pendingConfirmation.value?.approvalMode === 'ADMIN',
  );
  const confirmationCanDecide = computed(
    () => Boolean(pendingConfirmation.value)
      && (!confirmationNeedsAdmin.value || isToolApprover()),
  );
  const confirmationDialogVisible = computed(
    () => Boolean(pendingConfirmation.value) && !confirmationPromptHidden.value,
  );

  watch(pendingConfirmation, (confirmation) => {
    if (!confirmation) {
      confirmationChoices.value = {};
      return;
    }
    confirmationPromptHidden.value = false;
    confirmationChoices.value = Object.fromEntries(
      confirmation.tools.map((tool) => [tool.toolCallId, undefined]),
    );
  });

  let claimedConfirmationId = '';
  watch(
    [pendingConfirmation, chatActive],
    ([confirmation, active]) => {
      const next = active && confirmation ? confirmation.confirmationId : '';
      if (claimedConfirmationId && claimedConfirmationId !== next) {
        releaseConfirmation(claimedConfirmationId);
      }
      claimedConfirmationId = next;
      if (next) claimConfirmation(next);
    },
    { immediate: true },
  );
  onBeforeUnmount(() => {
    if (claimedConfirmationId) releaseConfirmation(claimedConfirmationId);
  });

  function decideAll(choice: ConfirmationChoice): void {
    const confirmation = pendingConfirmation.value;
    if (!confirmation) return;
    confirmationChoices.value = Object.fromEntries(
      confirmation.tools.map((tool) => [tool.toolCallId, choice]),
    );
  }

  async function submitConfirmation(): Promise<void> {
    const confirmation = pendingConfirmation.value;
    if (!confirmation || !confirmationCanDecide.value || !confirmationAllDecided.value) return;
    const decisions: ToolConfirmationDecision[] = confirmation.tools.map((tool) => ({
      toolCallId: tool.toolCallId,
      approved: confirmationChoices.value[tool.toolCallId] !== 'deny',
      applyToolRule: confirmationChoices.value[tool.toolCallId] === 'allow_tool',
    }));
    if (confirmationNeedsAdmin.value) {
      try {
        await approveAsAdministrator(decisions);
        confirmationPromptHidden.value = true;
      } catch {
        // 失败原因已写入当前会话的错误区，确认弹窗保留以便修改或重试。
      }
      return;
    }
    await confirm(decisions);
  }

  async function denyAllAndSubmit(): Promise<void> {
    decideAll('deny');
    await submitConfirmation();
  }

  return {
    confirmationChoices,
    confirmationPromptHidden,
    confirmationAllDecided,
    confirmationNeedsAdmin,
    confirmationCanDecide,
    confirmationDialogVisible,
    decideAll,
    submitConfirmation,
    denyAllAndSubmit,
  };
}
