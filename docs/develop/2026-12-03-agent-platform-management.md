# 2026-12-03 Agent 平台管理前端

> 后续修订：删除“权限”菜单，角色页拆为 IAM 平台角色（只读）和 Agent 数据角色（CRUD）。
> 最终口径见 [`2026-12-03-agent-data-role-ui.md`](2026-12-03-agent-data-role-ui.md)。

新增“平台管理”导航组：

```text
用户
角色
权限
工具审批
权限规则
```

权限规则从“能力资源”移动到该组，路由仍是 `/permission-rules`，已有链接不受影响。

新增页面：

- `PlatformUsersPage.vue`：IAM Agent 成员只读视图。
- `PlatformRolesPage.vue`：Agent 平台角色 CRUD 与权限组合。
- `PlatformPermissionsPage.vue`：Agent 平台权限目录 CRUD。
- `ToolApprovalsPage.vue`：待审批工具调用列表、参数查看、逐工具决定与恢复执行。

接口边界：

- IAM 数据使用同源 `/iam/**`，不能拼 Agent 服务前缀。
- Agent 审批使用 `/agent-platform/api/tool-approvals`。
- 门户 Vite 新增 `/agent-platform -> 9091`。
- Agent Vite 新增 `/iam -> 9090`，供直接打开 5273 时调试。

验证：

```text
typecheck   通过
build       通过
tests       202 passed
```
