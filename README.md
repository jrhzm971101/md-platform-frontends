# md-platform-frontends

Mindigital 四个前端的统一工作区：

| 应用 | 目录 | 路径 | 登录 |
| --- | --- | --- | --- |
| 门户 | `md-portal-homepage` | `/` | 登录页与平台导航 |
| Agent | `agent-contro-plane` | `/agent/` | 复用门户会话 |
| 数据 | `md-data-hub` | `/data/` | 复用门户会话 |
| Personnel | `personnel-web` | `/personnel/` | 复用门户会话 |

后端服务代码不在本仓库中。四个 SPA 通过同源 localStorage 共享访问票和刷新票。

本目录是独立前端仓库，不能嵌入 `md-admin-platform` 的源码树。生产构建时由根目录
`Dockerfile` 把四个应用收进同一个 Nginx 镜像。

## 开发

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

门户开发服务器负责代理其余三个 SPA，保持同 origin。

所有真实 API 请求统一经过 Gateway：

```text
Vite 开发服务器 -> http://localhost:8080 -> IAM / Agent / Data / Personnel
```

四个前端的代理不再直接访问 9090、9091、9092、9130。需要覆盖本地 Gateway
地址时，在各应用环境中设置 `VITE_DEV_GATEWAY`。Gateway 负责 JWT 验签和平台准入，
下游服务保留验签作为纵深防御。

## 构建与测试

```bash
npm run typecheck:frontends
npm run test:frontends
npm run build:frontends
```

## 统一镜像

```bash
docker build -t md-platform-frontends:local .
docker run --rm -p 18080:80 \
  -e MD_GATEWAY_UPSTREAM=http://md-gateway:8080 \
  md-platform-frontends:local
```

详见 [docs/FRONTEND_MONOREPO.md](docs/FRONTEND_MONOREPO.md)。
