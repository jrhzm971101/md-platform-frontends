# md-portal-homepage（统一门户）

Mindigital 的统一入口，只负责登录和平台导航。登录一次后，从门户进入 Agent、数据与
Personnel 三个独立 SPA。

门户不承载业务页面，也不包含 Personnel 的用户、角色或权限管理代码。四个前端统一定义在
上级 npm workspace `md-platform-frontends` 中，后端仓库 `md-admin-platform` 不保存任何
前端源码。

## 运行

| 项 | 值 |
| --- | --- |
| 端口 | `5274`（排在业务平台之前，`md-data-hub` 用 5275） |
| 技术栈 | Vue 3 + vue-router，**不引 Element Plus**（见下） |
| 后端依赖 | md-iam（`/api`、`/user`、`/iam`）；预留 `GET /api/platforms` |

```powershell
npm install
npm run dev        # http://localhost:5274
npm run typecheck  # vue-tsc --noEmit
npm test           # vitest run
```

### mock 开关

`.env.local` 里的 `VITE_USE_MOCK` 控制是否启用内置演示账号：

- `true`：不连接后端，使用演示账号走通登录和门户导航。
- `false`：连接真实 md-iam；开发服务器把 `/api` 代理到 `http://localhost:9090`。

联调 Personnel 的真实用户、角色和权限接口时必须设为 `false`。mock 登录生成的是
演示 JWT，真实 IAM 不会接受；对应的本地 `.env.local` 被 Git 忽略。

演示账号：

| 账号 | 密码 | 全局角色 | 可进平台 |
| --- | --- | --- | --- |
| `tanghu` | `admin123` | SUPER_ADMIN | 全部三个 |
| `wang.fang` | `admin123` | ADMIN | data、agent |
| `li.ming` | `viewer123` | VIEWER | 仅 data |

给三个账号而不是一个，是因为门户最该被验证的逻辑就是「有的平台进得去、有的进不去」。
只留一个超管的话，权限过滤那条分支等于从没跑过。

### 跳转地址

`.env.local` 里的 `VITE_DATA_URL` / `VITE_AGENT_URL` / `VITE_PERSONNEL_URL` 默认都是
同源子路径：`/data/`、`/agent/`、`/personnel/`。

门户开发服务器会把这三个前缀分别代理到 5275、5273、5276。因此统一从
`http://localhost:5274/` 访问即可，四个 SPA 共享同一 origin 和登录会话。

## 目录

```
src/
  api/           传输层与后端契约（http.ts 是唯一发请求的地方）
    mock/        纯前端的假后端：demo 账号 + 结构合法的假 JWT
  app/router.ts  门户首页与登录路由
  components/    BrandMark（品牌标记）、PlatformIcon（三个平台图标）
  lib/           会话、平台目录
  pages/         LoginPage、HomePage
  styles/        tokens.css（与 md-data-hub 同源）、controls.css、index.css
```

## 两条要知道的约定

**样式同源。** `src/styles/tokens.css` 是从 `md-data-hub/src/styles/tokens.css`
逐字复制过来的（复制时用 hash 校验过），只在文末追加了三档平台强调色。
要改颜色、字号、圆角，先改 `md-data-hub` 再同步过来 —— 只改这一份的话，
两个前端会慢慢跑偏，而这套视觉全部依赖于「看起来是同一套产品」。

**不引组件库。** 登录页和导航页共用一套原生控件和设计令牌，为此引入完整组件库不划算；
界面的一致性主要来自留白、字号和控件高度。
`controls.css` 里的控件规格不是新定的，是照业务控制台实测值复用的
（控件高 36/42px、圆角 8px、主色实心按钮）。

## Personnel 管理端

Personnel 已拆为同仓库内的独立应用 `personnel-web`，通过 `/personnel/` 访问。
它复用门户登录态，但单独维护用户、平台成员、角色和权限，不在门户内增加业务路由。

## 还没做完的部分

这些是**已知缺口**，不是遗漏：

1. **平台清单写在 `src/lib/platforms.ts` 里**，不是从后端拉的。
   将来 iam 提供 `GET /api/platforms`（数据源是 `md_iam.platform` 表，
   按 `user_platform` 过滤），到时只改 `loadPlatforms` 一个函数，页面代码不动。
2. **业务平台的资源级授权仍在各平台内部。** 本页维护平台角色和权限码，
   具体的 Agent / ToolGroup 资源范围不属于门户。
3. **平台清单仍写在 `src/lib/platforms.ts`。** 后续接入 IAM `platform` 表时替换数据源即可。

## 后端契约

`POST /api/auth/login` → `{ token, userId, username, role, platforms }`（**没有 displayName**）

`GET /api/auth/me` → `{ userId, username, displayName, role, platforms, platformRoleCodes, platformPermissions, authProvider }`

RBAC 管理接口：`/user/users/**`、`/iam/roles/**`、`/iam/permissions/**`、`/iam/members/**`。

md-iam 的错误响应同时设置真实 HTTP 状态和 `R.code`。`src/api/http.ts` 同时检查状态码与
`body.code`，兼容网关和 Spring Security 的空响应体。
