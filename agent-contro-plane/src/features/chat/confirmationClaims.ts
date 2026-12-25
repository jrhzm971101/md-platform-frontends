/*
 * 对话页本地确认框与全局确认收件箱的协作。
 *
 * 同一个确认工单如果已经由当前激活的对话页 SSE 弹窗接管，全局壳层不要重复再弹一次；
 * 对话页切走（KeepAlive 失活）或离开页面时释放 claim，全局壳层在任意页面继续强制弹出。
 */
import { reactive } from 'vue';

const claimed = reactive(new Set<string>());

export function claimConfirmation(confirmationId: string): void {
  if (confirmationId) claimed.add(confirmationId);
}

export function releaseConfirmation(confirmationId: string): void {
  if (confirmationId) claimed.delete(confirmationId);
}

export function isConfirmationClaimed(confirmationId: string): boolean {
  return claimed.has(confirmationId);
}
