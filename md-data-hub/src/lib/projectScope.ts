/*
 * 项目作用域：控制台所有请求都要带上当前项目（MTN-Uganda / MTN-Ghana …）。
 * 请求头由这里统一提供，页面组件不直接拼 header。
 *
 * 和 agent-contro-plane 的 namespaceScope 是同一个思路，
 * 区别是这里的第二维不是「环境」而是「项目」——DataHub 的指标、规则、
 * 宽表全部按项目隔离，跨项目读数据是本领域最严重的错误。
 */
import { ref } from 'vue';

export interface Scope {
  /** 项目代号，对应宽表后缀（mfs_lending_api_v101_vw / _gh）。 */
  project: string;
  /** 数据环境：prod 走真实数仓，staging 走影子库。 */
  environment: string;
}

const STORAGE_KEY = 'dh.scope';

export const PROJECTS: Array<{ value: string; label: string }> = [
  { value: 'MTN-Uganda', label: 'MTN-Uganda' },
  { value: 'MTN-Ghana', label: 'MTN-Ghana' },
];

function readStored(): Scope {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<Scope>;
      if (parsed.project && parsed.environment) {
        return { project: parsed.project, environment: parsed.environment };
      }
    }
  } catch {
    // 忽略：存储不可用时回落默认 scope
  }
  return { project: 'MTN-Uganda', environment: 'prod' };
}

export const scope = ref<Scope>(readStored());

export function setScope(next: Scope): void {
  scope.value = next;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 忽略
  }
}

export function setProject(project: string): void {
  setScope({ ...scope.value, project });
}

export function scopeLabel(current: Scope = scope.value): string {
  return `${current.project} / ${current.environment}`;
}

/** 请求头注入点：不带项目头会读到别的项目的数据。 */
export function projectHeaders(current: Scope = scope.value): Record<string, string> {
  return {
    'X-Project': current.project,
    'X-Environment': current.environment,
  };
}
