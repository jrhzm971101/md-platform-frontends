# md-data-hub 控制台

数据平台监控与告警控制台前端。视觉按火山方舟（Ark）控制台皮肤实现，工程结构对齐 `agent-contro-plane`。

## 技术栈

- Vue 3.5 + TypeScript 5.7 + Vite 6
- Element Plus 2.9（按需引入 + 主题令牌覆盖）
- vue-router 4、Pinia、TanStack Query 5、VueUse
- Vitest 2 + jsdom；图表为手写 SVG，不引图表库

## 快速开始

```bash
npm install
npm run dev        # 开发服务器 http://localhost:5275/data/，/api 反向代理到 9092
npm test           # 单元测试
npm run typecheck  # vue-tsc 类型检查
npm run build      # 类型检查 + 生产构建
```

## 页面

| 分组 | 路由 | 页面 |
| --- | --- | --- |
| — | `/indicators` | 指标字典库（含详情抽屉：口径、血缘、近 7 天走势、自检） |
| 告警与监控 | `/monitor` | 核心指标监控（规则卡片墙，按 P0–P3 分级） |
| 告警与监控 | `/alerts` | 数据异常报警（含详情抽屉处置、AI 归因分析、批量操作） |
| 告警与监控 | `/rules` | 规则管理（含条件组向导、试跑） |
| 报表中心 | `/reports/quick` | 快速生成报表 |
| 报表中心 | `/reports/schedule` | 定时推送报表 |
| 报表中心 | `/reports/templates` | 报表模板配置 |
| 报表中心 | `/reports/history` | 历史报表检索 |
| 报表中心 | `/reports/special` | 专项报告模板 |
| 数据分析中心 | `/analytics/ops` `/risk` `/model` | 运营 / 风控 / 模型数据中心 |
| 系统设置 | `/settings/accounts` | 账号管理 |
| 系统设置 | `/settings/roles` | 角色权限 |

## 目录结构

```
src/
  api/          # 接口层：页面只依赖这里的函数签名，mock 与 HTTP 实现可互换
    mock/       # 演示数据与推导逻辑（dataset.ts）+ 鉴权/延迟模拟（runtime.ts）
  app/          # 应用外壳：路由、侧栏模型、命令面板、权限判定
  components/   # 业务组件（抽屉、弹窗、向导）
    ui/         # 通用展示组件（卡片、表头、徽标、走势图…）
  lib/          # 纯函数：格式化、条件表达式、会话、查询键、报表章节
  pages/        # 页面，与路由一一对应
  styles/       # tokens.css（设计令牌）→ element.css（组件覆盖）→ index.css（全局）
```

样式加载顺序在 `src/main.ts` 固定为 `element-plus/dist/index.css` → `tokens.css` → `element.css` → `index.css`。Element Plus 的 CSS 变量在 `element.css` 里被映射到令牌，改主题只改 `tokens.css`。

## 设计令牌

`src/styles/tokens.css` 是颜色 / 间距 / 圆角 / 层级的唯一来源，色值取自 Ark 控制台的实测值：

- 主色 `#5252FF`（蓝紫调），页面外壳 `#F6F6FC` + 内容区纯白，分区靠底色差而非投影
- 层级只用 1px 描边，阴影仅给浮层
- 文字三级 `#0B0B0F` / `#3F3F51` / `#787891`
- 命名与 `agent-contro-plane` 一致（`--bg` / `--panel` / `--bd` / `--t1` / `--pri`…）

## 数据来源

开关在 `.env.local`（当前为 `false`，即联调态，走真实后端）：

```
VITE_USE_MOCK=true   # true = 纯 mock，脱离后端跑通所有页面；false = 走后端
```

### 局部联调：账号/角色为什么单独一个开关

```
VITE_USE_MOCK_RBAC=true
```

账号与角色的数据源是 **md-iam**，不在 data-platform 里。做「指标字典」的局部联调时
`VITE_USE_MOCK=false` 会把它们也指向真后端，于是 `/api/accounts`、`/api/roles` 返回 **401**，
角色并出来的权限集就是空的 —— 而 `AppShell` 的 `visibleGroups` 是按 `can()` 过滤的，
结果是 **左侧导航整条消失**，页面上却没有任何报错（路由没有权限守卫，直接敲 URL 还能进页面）。

所以这两个模块单独一个开关：

- **默认跟随 `VITE_USE_MOCK`**，即「全真」与「全 mock」两种既有形态完全不受影响。
- 局部联调时置为 `true`：指标走真后端，账号/角色继续用本地种子（**改动不落库**）。
  启动时控制台会打一条 warn 说明有哪些模块在用种子数据。
- `usePerms` 在权限源报错时也会打 warn，直接点出「导航会全部隐藏」——
  这类「静默地少一块」不能再靠猜。

等 md-iam 也起来了，把它改回 `false` 即可。

后端地址在 `vite.config.ts` 的 `server.proxy` 里改（默认 `http://localhost:9092`，即
data-platform 的本地端口）。mock 模式下 `api/*` 在 `USE_MOCK` 分支直接返回，前端不发请求，
所以代理端口写错也只会在切到真实后端时才暴露。

联调前要确认三件事：

1. data-platform 已在 9092 起来（`curl http://localhost:9092/data/ping` 有响应）。
2. `md_data` 库已建好并灌过 `data-platform/docs/db/md_data.sql` —— 列表接口要读
   `metric_def` / `metric_tag` / `alert_rule_condition`，还要读 `metric_fact` 取当前值。
3. 鉴权已放行：本机用 `data-platform/local-permit.yml` 启动（写法见该文件头部注释）。
   不放行的话，接口一律 401，页面会显示「请求失败 (401)」。

演示数据集中在一个文件（`src/api/mock/dataset.ts`），页面之间的数字是互相推导出来的（例如监控卡片的分级计数来自启用中的规则，不是写死的常量），改一处其余会跟着变，避免出现「卡片说 3 条、列表里有 5 条」。

## 校验

`npm test` 覆盖的是页面之间的关系而不是渲染快照：口径一致性、时间字段的先后、序列量级、权限树的叶子与通配、报表章节合法性等。改动 mock 或格式化逻辑后先跑这一组。
