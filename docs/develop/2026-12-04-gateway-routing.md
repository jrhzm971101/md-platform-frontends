# 2026-12-04 前端 API 统一走 Gateway

## 修改目标

本地开发与生产使用同一套请求入口：

```text
浏览器
  -> Vite 开发服务器（页面与同源代理）
  -> md-gateway:8080
  -> md-iam / agent-platform / data-platform / personnel-platform
```

浏览器不直接访问 9090、9091、9092、9130。

## 修改内容

- 门户的 `/api`、`/user`、`/iam`、`/auth` 全部代理到 Gateway。
- 门户补充 `/data-platform`、`/personnel-platform` 代理。
- Agent 的 `/agent-platform`、`/api`、`/iam` 全部代理到 Gateway。
- DataHub 的 `/data-platform`、`/api`、`/iam` 全部代理到 Gateway。
- Personnel 的 `/api`、`/user`、`/iam`、`/personnel-platform` 全部代理到 Gateway。
- 页面段 `/agent`、`/data`、`/personnel` 仍代理到各自 Vite 开发服务器。
- 为 DataHub 增加开发环境 API 基地址 `/data-platform`。
- 支持 `VITE_DEV_GATEWAY` 覆盖本地网关地址，默认 `http://localhost:8080`。

## 鉴权边界

- 登录、刷新票和 JWT 验签由 Gateway 作为统一入口完成。
- Gateway 继续校验 JWT 的 `platforms` claim，决定用户能否进入对应平台。
- Gateway 原样透传 `Authorization`，下游业务服务继续验签作为纵深防御，
  防止绕过网关直连时失去身份约束。
- Agent 的资源级权限、数据角色权限和工具权限仍由 Agent 服务判断。

## 验证要求

- 四个前端页面均返回 200。
- 通过 Gateway 登录成功并返回 JWT。
- 无 Token 访问受保护接口返回 401。
- 携带正确 Token 访问对应平台接口可通过 Gateway 转发。
- `/agent-platform`、`/data-platform`、`/personnel-platform` 不做 StripPrefix，
  下游必须收到与服务 context-path 一致的前缀。

## 本次验证结果

- `npm run typecheck:frontends`：通过。
- `npm run test:frontends`：337 项通过。
- `npm run build:frontends`：四个前端生产构建通过。
- 通过 Gateway 使用 `admin/admin123` 登录成功。
- 门户 Vite -> Gateway -> IAM `/api/auth/me`：200。
- 门户 Vite -> Gateway -> Agent `/agent-platform/api/agents`：200。
- Agent Vite -> Gateway -> Agent：200。
- Data Vite -> Gateway -> Data：200。
- Personnel Vite -> Gateway -> IAM：200。
- 无 Token 经门户代理访问 Agent 接口：401。
