# 2026-12-03 Agent 平台角色与数据角色前端

## 角色页调整

Agent 平台“角色”页面拆成两个模式：

```text
平台角色（IAM，只读）
数据角色（Agent 本地 CRUD）
```

平台角色按编码分类：

```text
AGENT_USER      -> 只读用户
AGENT_APPROVER  -> 审批者
AGENT_OPERATOR  -> 管理者
AGENT_ADMIN     -> 超级管理员
```

页面展示平台角色的能力（只读、只读+审批、读写）和 IAM 权限码，不提供修改。

侧栏同时读取 JWT 中的 Agent 平台权限决定菜单可见性。缺少权限的菜单直接隐藏；
直接输入路由仍会被后端 403 拦截，隐藏菜单不作为授权依据。

## 数据角色

数据角色支持：

- 新增、编辑、删除；
- 编码、名称、说明、启停状态；
- 绑定 Agent 平台用户；
- 绑定 11 类资源：

```text
AGENT / PROMPT / SKILL / MCP / TOOL / MIDDLEWARE
MODEL / WORKFLOW / CHANNEL / ENVIRONMENT / TOOL_GROUP
```

资源下拉会显示创建人和来源。Tool 与 Middleware 标记为代码扫描资源，普通用户默认不可见，
必须由数据角色显式授权。

## 菜单

移除 Agent 平台“权限”菜单与页面。

最终“平台管理”：

```text
用户 -> 角色 -> 工具审批 -> 权限规则
```

`/permissions` 保留兼容跳转，最终落到 `/roles`。

## 验证

```text
typecheck 通过
build     通过
202 tests passed
```
