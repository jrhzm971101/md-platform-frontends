import type { AgentRow } from '@/api/controlplane/types';

export function agentDisplayName(
  rows: AgentRow[] | null | undefined,
): (name: string) => string {
  const byName = new Map((rows ?? []).map((row) => [row.agentName, row.displayName]));
  return (name: string) => byName.get(name)?.trim() || '未知 Agent';
}
