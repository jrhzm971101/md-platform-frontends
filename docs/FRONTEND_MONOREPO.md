# 前端单仓与统一镜像

## 目录

四个前端通过根目录 npm workspace 收拢在同一个仓库：

| 页面 | 目录 | 开发端口 | 部署路径 | 登录 |
| --- | --- | --- | --- | --- |
| 门户 | `md-portal-homepage` | 5274 | `/` | 登录页 |
| Agent | `agent-contro-plane` | 5273 | `/agent/` | 复用门户会话 |
| 数据 | `md-data-hub` | 5275 | `/data/` | 复用门户会话 |
| Personnel | `personnel-web` | 5276 | `/personnel/` | 复用门户会话 |

门户只负责登录和平台入口。Personnel 只维护用户、角色、权限和成员关系，不含登录页。

仓库边界：

- 本仓库独立于 `md-admin-platform`，后端仓库不保存四个 SPA 的源码、依赖或构建配置。
- 四个应用只共享协议和会话 key，不相互 import 业务代码。
- 统一镜像只负责静态资源和同源反向代理，不打包后端 JVM。

## 本地开发

根目录执行：

```bash
npm install
npm run dev
```

统一从门户访问：

```text
http://localhost:5274/
http://localhost:5274/agent/
http://localhost:5274/data/
http://localhost:5274/personnel/
```

门户 Vite 将 `/agent`、`/data`、`/personnel` 代理到各自开发端口，保证四个 SPA
在同一 origin 下共享 `md.token` / `md.refresh`，不需要复制登录实现。

类型检查、测试和构建：

```bash
npm run typecheck:frontends
npm run test:frontends
npm run build:frontends
```

## 统一镜像

`Dockerfile` 在同一个多阶段构建中编译四个 SPA，最终产出一个 Nginx 镜像：

```bash
docker build -t md-platform-frontends:local .
docker run --rm -p 18080:80 \
  -e MD_GATEWAY_UPSTREAM=http://md-gateway:8080 \
  md-platform-frontends:local
```

或在网关可从宿主机访问时：

```bash
docker compose up --build
```

页面路径：

```text
/            -> 门户
/agent/      -> Agent 控制台
/data/       -> 数据平台
/personnel/  -> 人事与权限中心
```

所有 `/api`、`/auth`、`/user`、`/iam` 和 `*-platform` 请求统一转发到
`MD_GATEWAY_UPSTREAM`。镜像只包含静态文件和 Nginx，不包含 Node.js 运行环境。

## 会话约定

四个前端必须使用同一组 localStorage key：

```text
md.token
md.refresh
md.user
```

生产环境依赖同源路径和共享 localStorage；若未来拆成不同域名，需要改为域级 Cookie
或 OAuth2 code 换票，不能直接把 token 放在 URL 中传递。
