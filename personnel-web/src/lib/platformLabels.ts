import type { PlatformCode } from '@/api/types';

export const PLATFORM_CODES: PlatformCode[] = ['personnel', 'agent', 'data'];

export const PLATFORM_LABELS: Record<PlatformCode, string> = {
  personnel: '人事平台',
  agent: 'Agent 智能平台',
  data: '数据平台',
};

export function platformLabel(code: string): string {
  return PLATFORM_LABELS[code as PlatformCode] ?? code;
}
