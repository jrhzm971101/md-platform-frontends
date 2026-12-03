/*
 * 路由表。
 *
 * meta.wide：把页面容器从 1320px 放宽到 1680px。凡是「多列表格」的页面都要打开 ——
 * 指标字典有 8 列、规则管理的条件表达式是一整句话，压在 1320px 里会把列挤到截断。
 * 偏阅读的页面（快速生成报表、模板配置）保持窄栏，行长才好读。
 */
import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';

/*
 * 路由 base 取 Vite 的 BASE_URL（= vite.config.ts 的 base）。
 *
 * 不写死 '/data/' 的原因：本地 dev 和"独立部署"都跑在根路径，只有打包进
 * "一包多站"（门户 + 数据平台同一个 nginx）时才在 /data/ 下。
 * 用 BASE_URL 一处生效，避免"打包记得改、本地忘了改"这种来回改代码的部署方式。
 */

declare module 'vue-router' {
  interface RouteMeta {
    /** 放宽页面容器宽度，见文件头说明。 */
    wide?: boolean;
  }
}

const routes: RouteRecordRaw[] = [
  { path: '/', redirect: '/indicators' },
  {
    path: '/indicators',
    name: 'indicators',
    meta: { wide: true },
    component: () => import('@/pages/IndicatorsPage.vue'),
  },
  {
    path: '/monitor',
    name: 'monitor',
    meta: { wide: true },
    component: () => import('@/pages/MonitorPage.vue'),
  },
  {
    path: '/alerts',
    name: 'alerts',
    meta: { wide: true },
    component: () => import('@/pages/AlertsPage.vue'),
  },
  {
    path: '/rules',
    name: 'rules',
    meta: { wide: true },
    component: () => import('@/pages/RulesPage.vue'),
  },
  {
    path: '/reports/quick',
    name: 'report-quick',
    component: () => import('@/pages/reports/QuickReportPage.vue'),
  },
  {
    path: '/reports/schedule',
    name: 'report-schedule',
    meta: { wide: true },
    component: () => import('@/pages/reports/SchedulePage.vue'),
  },
  {
    path: '/reports/templates',
    name: 'report-templates',
    component: () => import('@/pages/reports/TemplatesPage.vue'),
  },
  {
    path: '/reports/history',
    name: 'report-history',
    meta: { wide: true },
    component: () => import('@/pages/reports/HistoryPage.vue'),
  },
  {
    path: '/reports/special',
    name: 'report-special',
    // 卡片墙：5 张卡按 3 列排，比窄栏里的 2 列少一行、也不会有卡片落单
    meta: { wide: true },
    component: () => import('@/pages/reports/SpecialPage.vue'),
  },
  {
    path: '/analytics/ops',
    name: 'analytics-ops',
    meta: { wide: true },
    component: () => import('@/pages/analytics/OpsDataPage.vue'),
  },
  {
    path: '/analytics/risk',
    name: 'analytics-risk',
    meta: { wide: true },
    component: () => import('@/pages/analytics/RiskDataPage.vue'),
  },
  {
    path: '/analytics/model',
    name: 'analytics-model',
    meta: { wide: true },
    component: () => import('@/pages/analytics/ModelDataPage.vue'),
  },
  {
    path: '/settings/accounts',
    name: 'accounts',
    meta: { wide: true },
    component: () => import('@/pages/settings/AccountsPage.vue'),
  },
  {
    path: '/settings/roles',
    name: 'roles',
    meta: { wide: true },
    component: () => import('@/pages/settings/RolesPage.vue'),
  },
  { path: '/:pathMatch(.*)*', redirect: '/indicators' },
];

export const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior: () => ({ top: 0 }),
});
