/** 门户用到的后端类型。字段名与 md-iam 的返回体一一对应，不要在这里改名。 */

/**
 * 登录/换票返回（md-iam AuthController.TokenResp）。注意：**不含 displayName**。
 *
 * refreshToken 与 expiresIn 是 iam 后来加的字段。访问票（token）只有 30 分钟，
 * 过期后靠 refreshToken 静默续期，用户无感知。详见 api/http.ts 的 401 处理。
 */
export interface LoginResp {
  token: string;
  /** 刷新票（7 天）。只在换票时用，不要塞进任何请求头。 */
  refreshToken: string;
  /** 访问票有效期（秒）。用于提前换票，避免撞上 401。 */
  expiresIn: number;
  userId: string;
  username: string;
  role: string;
  platforms: string[];
}

/** /api/auth/me 返回（md-iam 从 JWT claims 里挑出来的字段）。 */
export interface PortalUser {
  userId: string;
  username: string;
  /** 只有 me 接口有；登录接口不带，所以登录后要再拉一次 me 才能显示姓名。 */
  displayName?: string;
  /** 全局角色：SUPER_ADMIN / ADMIN / VIEWER */
  role: string;
  /** 能进入的平台编码，对应 platform.code（agent/data/personnel）。 */
  platforms: string[];
  /** 本次身份来源：local / feishu / wecom */
  authProvider?: string;
  /** 当前用户在平台内拥有的角色编码。 */
  platformRoleCodes?: Record<string, string[]>;
  /** 当前用户在平台内拥有的权限码并集。 */
  platformPermissions?: Record<string, string[]>;
  /** 权限版本号，角色或成员变化后递增。 */
  permissionVersion?: number | null;
}

export type PlatformCode = 'agent' | 'data' | 'personnel';

export interface UserRow {
  id: number;
  username: string;
  displayName: string;
  role: string;
  status: number;
  createdAt: string;
}

export interface PermissionView {
  id: number;
  platform: PlatformCode;
  code: string;
  name: string;
  type: 'menu' | 'button' | 'api';
  parentId: number | null;
  sort: number;
  builtIn: boolean;
  status: number;
}

export interface RoleView {
  id: number;
  platform: PlatformCode;
  code: string;
  name: string;
  description: string | null;
  builtIn: boolean;
  status: number;
  permissions: PermissionView[];
}

export interface AccessView {
  userId: number;
  username: string;
  displayName: string;
  globalRole: string;
  status: number;
  platforms: PlatformCode[];
  platformRoles: Record<string, string[]>;
  platformPermissions: Record<string, string[]>;
}

export interface RoleUpsert {
  platform: PlatformCode;
  code: string;
  name: string;
  description: string;
  permissionIds: number[];
  enabled: boolean;
}

export interface PermissionUpsert {
  platform: PlatformCode;
  code: string;
  name: string;
  type: 'menu' | 'button' | 'api';
  parentId: number | null;
  sort: number;
  enabled: boolean;
}
