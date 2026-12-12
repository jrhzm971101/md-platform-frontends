# Agent 控制台当前用户展示修复

日期：2026-12-12

## 问题

通过统一门户以 `liuwei` 登录后，Agent 平台后端记录的创建人、操作人均为 `liuwei`，
但左下角登录信息固定显示 `AD / admin`。

## 根因

1. `AppShell.vue` 将头像和用户名写死为 `AD`、`admin`，与当前登录身份无关。
2. `readCurrentUsername()` 优先读取 `md.user`，其次才读取 JWT。若浏览器里残留旧账号快照，
   展示层可能继续显示旧用户名。

后端 `ActorHeaderWebFilter` 会使用 JWT 的 `preferred_username` 覆盖客户端 `X-Operator`，
因此实际写入的 `created_by` / `updated_by` 始终是正确的 `liuwei`。

## 修改

- Agent 控制台当前用户名改为从 `readCurrentUsername()` 动态读取。
- 头像首字母改为根据当前用户名动态计算，不再固定为 `AD`。
- `readCurrentUsername()` 改为 JWT `preferred_username` 优先，`md.user` 只作为兜底快照。

JWT 代表当前会话，是身份权威来源；`md.user` 只用于展示，不应覆盖当前令牌身份。

## 验证

```text
npm run test -w agent-control-plane-console -- src/lib/auth.test.ts
6 tests passed

npm run typecheck -w agent-control-plane-console
passed
```
