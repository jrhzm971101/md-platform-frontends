# 2026-12-04 Agent 超管菜单修复

## 现象

Agent 前端已经定义并注册了用户、角色、工具审批和权限规则页面，但 SUPER_ADMIN
登录后“平台管理”分组仍不显示。

## 原因

侧边菜单通过 JWT 的 `platform_permissions.agent` 过滤。当前 SUPER_ADMIN 的 Token
中该字段为空，而前端没有识别全局 `role=SUPER_ADMIN`，因此所有带权限码的管理菜单
都被过滤。

## 修改

- `readPlatformPermissions()` 在 `role=SUPER_ADMIN` 时返回菜单通配权限 `*`。
- `visibleNavGroups()` 识别通配权限，显示完整平台管理菜单。
- 普通用户仍严格按 `platform_permissions.agent` 中的权限码过滤。
- 新增鉴权解析与菜单过滤回归测试。

前端菜单权限只控制可见性，真正的 Gateway JWT 校验和后端资源授权不受影响。

## 验证

- `auth.test.ts` 与 `nav.test.ts`：7 项通过。
- `vue-tsc --noEmit`：通过。
- 重新刷新 Agent 页面后，SUPER_ADMIN 可看到用户、角色、工具审批和权限规则。
