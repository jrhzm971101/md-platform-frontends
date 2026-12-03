/*
 * 侧边导航模型。
 *
 * 分组直接对齐产品信息架构（监控 / 报表中心 / 数据分析中心 / 系统设置），
 * 分组与条目都在这里声明，AppShell 只负责渲染。
 *
 * 与 v10 原型的差异：原型里有 8 个菜单项（报表中心 5 个 + 数据分析中心 3 个）
 * 点进去只有标题会变、内容是上一个页面的残留。这里每一项都指向真实页面。
 */
export interface NavItem {
  key: string;
  label: string;
  path: string;
  /** 右侧计数徽标；badge 为空表示不显示。 */
  badge?: string;
  badgeTone?: 'default' | 'warn';
  /** 需要的权限点；不配表示所有登录用户可见。 */
  perm?: string;
}

export interface NavGroup {
  title: string;
  /** 分组需要的权限点；不满足时整个分组隐藏（系统设置的用法）。 */
  perm?: string;
  items: NavItem[];
}

export const navGroups: NavGroup[] = [
  {
    title: '',
    items: [{ key: 'indicators', label: '指标字典库', path: '/indicators', perm: 'indicator.view' }],
  },
  {
    title: '告警与监控',
    items: [
      { key: 'monitor', label: '核心指标监控', path: '/monitor', perm: 'alert.monitor' },
      { key: 'alerts', label: '数据异常报警', path: '/alerts', perm: 'alert.list' },
      { key: 'rules', label: '规则管理', path: '/rules', perm: 'alert.config' },
    ],
  },
  {
    title: '报表中心',
    perm: 'report.view',
    items: [
      { key: 'rpt_quick', label: '快速生成报表', path: '/reports/quick' },
      { key: 'rpt_schedule', label: '定时推送报表', path: '/reports/schedule' },
      { key: 'rpt_template', label: '报表模板配置', path: '/reports/templates', perm: 'report.config' },
      { key: 'rpt_history', label: '历史报表检索', path: '/reports/history' },
      { key: 'rpt_special', label: '专项报告模板', path: '/reports/special' },
    ],
  },
  {
    title: '数据分析中心',
    perm: 'data.view',
    items: [
      { key: 'data_ops', label: '运营数据中心', path: '/analytics/ops' },
      { key: 'data_risk', label: '风控数据中心', path: '/analytics/risk' },
      { key: 'data_model', label: '模型数据中心', path: '/analytics/model' },
    ],
  },
  {
    title: '系统设置',
    perm: 'system.account',
    items: [
      { key: 'accounts', label: '账号管理', path: '/settings/accounts', perm: 'system.account' },
      { key: 'rbac', label: '角色权限', path: '/settings/roles', perm: 'system.rbac' },
    ],
  },
];

export const allNavItems: NavItem[] = navGroups.flatMap((group) => group.items);

/** 路由名 → 顶栏标题。 */
export function titleForPath(path: string): string {
  const hit = allNavItems.find((item) => item.path === path);
  return hit?.label ?? '控制台';
}
