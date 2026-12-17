/*
 * 平台目录：门户首页那三张卡片的唯一数据源。
 *
 * 现在写死在前端，因为后端还没有这个接口。将来应该由 iam 提供
 * GET /api/platforms，数据源就是 md_iam 的 platform 表
 * （code / name / icon / home_path / api_prefix / callback_url，按 user_platform 过滤）。
 * 到那时只改 loadPlatforms 一个函数，其余不动。
 *
 * 那两列的分工（曾经只有一列叫 route_prefix，混着表达两件事，值还过期）：
 *   home_path  —— 就是这里的 url，门户卡片跳转的**页面**路径，/data/
 *   api_prefix —— 网关路由前缀，/data-platform/**，与前端无关
 *
 * 先写死还有一个好处：门户的视觉可以脱离后端反复打磨，
 * 不用等 iam 的库迁完（它现在连不上库）。
 */
import type { PortalUser } from '@/api/types';

/** 平台强调色的变量名。色值定义在 styles/tokens.css，这里只引用。 */
export type Accent = 'pri' | 'blu' | 'tl' | 'rose';

export interface PlatformDef {
  /** 平台编码，与 md_iam.platform.code 以及 JWT 的 platforms claim 对齐。 */
  code: string;
  name: string;
  /** 英文名，卡片上做小字用（云厂商控制台都有这一行）。 */
  en: string;
  desc: string;
  /** 能力清单，卡片上最多显示三条。 */
  caps: string[];
  accent: Accent;
  /** 跳转地址：生产是网关路径前缀，同域名所以 token 天然共享。 */
  url: string;
}

export const PLATFORMS: PlatformDef[] = [
  {
    code: 'data',
    name: '数据平台',
    en: 'DataHub',
    desc: '统一查看业务指标、运行监控与数据告警。',
    caps: ['指标字典库', '核心指标监控', '数据异常报警', '报表中心'],
    accent: 'pri',
    url: import.meta.env.VITE_DATA_URL ?? '/data/',
  },
  {
    code: 'agent',
    name: 'Agent 智能平台',
    en: 'Agent Platform',
    desc: '管理智能体、工具接入与自动化执行。',
    caps: ['Agent 编排', '工具与 MCP', '知识库接入'],
    accent: 'blu',
    url: import.meta.env.VITE_AGENT_URL ?? '/agent/',
  },
  {
    code: 'study',
    name: '学习平台',
    en: 'Learning Platform',
    desc: '章节刷题、随机练习与错题回顾，随时巩固学习成果。',
    caps: ['章节练习', '随机刷题', '错题回顾'],
    accent: 'rose',
    url: import.meta.env.VITE_STUDY_URL ?? '/study',
  },
  {
    code: 'personnel',
    name: '人事平台',
    en: 'Personnel Platform',
    desc: '管理组织成员、角色权限与操作审计。',
    caps: ['用户与角色', '平台成员', '审计日志'],
    accent: 'tl',
    url: import.meta.env.VITE_PERSONNEL_URL ?? '/personnel/',
  },
];

/** 强调色映射成 CSS 变量，组件里直接内联绑定，避免到处写三元表达式。 */
export function accentVars(accent: Accent): Record<string, string> {
  return {
    '--acc': `var(--${accent})`,
    '--acc-bg': `var(--${accent}-bg)`,
    '--acc-line': `var(--${accent}-line)`,
  };
}

/*
 * 当前用户能进的平台。
 *
 * SUPER_ADMIN 跨平台，直接给全量；其余按 JWT 的 platforms claim 过滤。
 * 编码对不上平台目录时静默跳过：iam 里多配一个还没上线的平台编码是常事，
 * 不应该让门户为了一个陌生编码渲染出一张点不动的卡。
 */
export function platformsFor(user: PortalUser | null): PlatformDef[] {
  if (!user) return [];
  if (user.role === 'SUPER_ADMIN') return PLATFORMS;
  const allowed = new Set(user.platforms ?? []);
  // 学习平台是纯前端演示，不依赖 IAM 平台授权，登录用户均可进入。
  return PLATFORMS.filter((item) => item.code === 'study' || allowed.has(item.code));
}

/** 无权限的平台。卡片要显示成「未授权」而不是直接消失，用户得知道自己缺什么。 */
export function deniedPlatforms(user: PortalUser | null): PlatformDef[] {
  if (!user) return [];
  if (user.role === 'SUPER_ADMIN') return [];
  const allowed = new Set(user.platforms ?? []);
  return PLATFORMS.filter((item) => item.code !== 'study' && !allowed.has(item.code));
}

/** 全局角色的中文展示。 */
export function roleLabel(role: string): string {
  const map: Record<string, string> = {
    SUPER_ADMIN: '超级管理员',
    ADMIN: '平台管理员',
    VIEWER: '只读',
  };
  return map[role] ?? role;
}

/** 登录方式的中文展示。 */
export function providerLabel(provider: string | undefined): string {
  const map: Record<string, string> = {
    local: '账号密码',
    feishu: '飞书扫码',
    wecom: '企微扫码',
  };
  return provider ? (map[provider] ?? provider) : '账号密码';
}
