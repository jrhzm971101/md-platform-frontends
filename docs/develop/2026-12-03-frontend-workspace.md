# 2026-12-03 前端独立工作区整理

## 背景

四个前端原先分散在后端仓库、门户目录和个人工作目录中。这样会产生三套问题：

1. 后端 Maven 仓库混入 `node_modules`、Vite 和 Nginx 配置。
2. 门户与 Personnel 的职责边界不清，门户不断累积业务页面。
3. 四个应用无法用一个构建和镜像统一交付。

本次将前端统一迁到独立目录：

```text
D:\jinran\code\md-platform-frontends
├── md-portal-homepage
├── agent-contro-plane
├── md-data-hub
└── personnel-web
```

## 仓库边界

- 后端仓库 `md-admin-platform` 不再包含任何 SPA 源码、npm workspace、前端
  Dockerfile 或 Nginx 配置。
- 本仓库通过 npm workspaces 统一安装、检查、测试和构建四个应用。
- 四个应用不互相 import；只共享同源会话约定：
  `md.token`、`md.refresh`、`md.user`。

## 应用职责

| 应用 | 职责 | 路径 |
| --- | --- | --- |
| 门户 | 登录、平台导航 | `/` |
| Agent | Agent 控制台 | `/agent/` |
| Data | 数据平台 | `/data/` |
| Personnel | 用户、成员、角色、权限 | `/personnel/` |

门户不包含 Personnel 业务组件；Personnel 不包含登录页，未登录时跳转门户登录页。

## 开发链路

门户 Vite 代理其余三个应用，统一从 5274 访问：

```text
/agent     -> localhost:5273
/data      -> localhost:5275
/personnel -> localhost:5276
```

本机独立启动子应用时可能无法完成登录，因为浏览器会话仍以门户 origin 为准。联调时优先
使用根目录 `npm run dev` 并从门户进入。

## 交付

- `Dockerfile` 多阶段构建四个 SPA，最终只保留 Nginx 和静态文件。
- `docker/frontends/default.conf.template` 负责子路径 History Fallback 与后端接口代理。
- `docker-compose.yml` 使用根目录 `Dockerfile`，通过 `MD_GATEWAY_UPSTREAM` 指定网关。

## 本次修正

- 修正 `docker-compose.yml` 引用不存在的 `Dockerfile.frontends` 的问题。
- 门户 README 改为只描述登录和导航，并补充 Personnel 的独立应用位置。
- 新增 Personnel README，明确无登录页、共享会话和接口代理方式。
- 更新门户首页注释，移除“Personnel 由门户 RBAC 页面承接”的旧描述。
- 后端架构、RBAC 与 k8s 文档同步改为独立前端仓库边界。

## 2026-12-03 Personnel 接口返回 HTML 修复

现象：从统一门户打开 `/personnel/` 后，用户、角色和权限接口返回门户
`index.html`，页面报「响应不是合法 JSON」。

根因：

- Personnel 的 RBAC 接口使用 `/user/**` 和 `/iam/**`，登录、换票使用 `/api/**`。
- Personnel 独立开发服务器 5276 代理了这三个前缀。
- 统一入口 5274 只代理 `/api`、`/agent`、`/data`、`/personnel`，请求
  `/user/**`、`/iam/**` 时被 Vite History Fallback 成 HTML。
- 该响应虽然也是 HTTP 200，但 `Content-Type` 是 `text/html`，不属于 IAM JSON 契约。

修复：

- 门户 Vite 增加 `/user`、`/iam` 到 `http://localhost:9090` 的代理。
- 统一入口与 Personnel 独立入口现在使用同一组 IAM 前缀。
- 恢复被 Git 忽略的本机 `.env.local`，设置 `VITE_USE_MOCK=false`。迁移目录后缺少
  这个文件会使门户使用 mock 登录，mock JWT 无法访问真实 Personnel 数据。

验证账号：`admin / admin123`。通过门户 5274 登录后检查：

```text
/api/auth/me                        200 application/json code=0
/user/users                         200 application/json code=0
/iam/roles?platform=personnel       200 application/json code=0
/iam/permissions?platform=personnel 200 application/json code=0
```

四个响应均不再是 HTML。

## 验证

```text
npm run build:frontends   通过
npm run test:frontends    通过

Portal       42 tests
Agent       198 tests
Data         92 tests
Personnel     1 test
```

当前机器没有 Docker CLI，因此镜像构建未在本机执行。Dockerfile 的四个 workspace
名称和产物路径已与各应用 `package.json`、`vite.config.ts` 核对一致。
