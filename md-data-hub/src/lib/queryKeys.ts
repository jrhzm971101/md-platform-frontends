/*
 * 查询键集中声明。
 *
 * 所有 queryKey 都在这里定义，失效时按同样的结构调用
 * queryClient.invalidateQueries —— 避免出现「拼接出来的键和失效时用的键不一致」。
 *
 * 注意：凡是受当前项目影响的数据，键里必须带 project。
 * 否则切项目时 vue-query 会命中上一个项目的缓存，页面看起来「没刷新」。
 */
import { scope } from './projectScope';

const project = () => scope.value.project;

export const queryKeys = {
  indicators: () => ['indicators', project()] as const,
  indicator: (id: number) => ['indicators', project(), id] as const,
  monitor: () => ['monitor', project()] as const,
  alerts: () => ['alerts', project()] as const,
  alert: (id: number) => ['alerts', project(), id] as const,
  rules: () => ['rules', project()] as const,
  rule: (id: number) => ['rules', project(), id] as const,

  reportQuick: () => ['reports', 'quick', project()] as const,
  reportSchedules: () => ['reports', 'schedules', project()] as const,
  reportTemplates: () => ['reports', 'templates', project()] as const,
  reportHistory: () => ['reports', 'history', project()] as const,
  reportSpecials: () => ['reports', 'specials', project()] as const,

  analytics: (domain: string) => ['analytics', domain, project()] as const,

  accounts: ['accounts'] as const,
  roles: ['roles'] as const,
  permissionTree: ['roles', 'permissions'] as const,

  aiAnalysis: (alertId: number) => ['ai', 'analysis', alertId] as const,
};
