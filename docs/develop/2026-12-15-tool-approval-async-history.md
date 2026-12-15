# 工具审批页面：异步提交、历史记录与管理员直批

日期：2026-12-15

本次修改对应后端 `2026-12-15-tool-approval-async-history.md`。

## 一、审批提交不再等待 Agent

`agent-contro-plane/src/api/platformGovernance.ts` 的 `decideToolApproval` 改为提交 JSON 并直接解析
`ToolApprovalDecisionResult`，不再读取 SSE：

```text
POST /api/tool-approvals/{confirmationId}/decision
  -> ACCEPTED
  -> 关闭审批抽屉
  -> 刷新工单列表
```

点击提交后 loading 只覆盖决定落库这一小段请求。Agent 在服务端后台继续执行，页面不等待模型、
工具链或完整回答结束。工单列表继续轮询，会自动刷新后台恢复状态。

## 二、审批历史不消失

`ToolApprovalsPage.vue` 现在展示：

- 状态筛选：全部 / 待审批 / 已处理；
- 审批状态：待审批 / 已通过 / 已拒绝 / 部分通过 / 已过期；
- 后台恢复状态：排队中 / 执行中 / 执行完成 / 等待下一次审批 / 恢复失败 / 已取消；
- 审批人、审批时间、审批备注、逐项工具允许 / 拒绝结果；
- 恢复失败原因。

已处理记录只读，只能查看，不能再提交决定。审批备注会随工单长期保存。

## 三、管理员可在聊天页直接确认 ADMIN 工单

`src/lib/auth.ts` 新增 `isToolApprover()`，按 JWT 判断：

```text
全局 ADMIN / SUPER_ADMIN
或 agent 平台权限包含 approval:review / agent:manage
```

`ChatPage.vue` 对 `approvalMode=ADMIN` 的工单：

- 当前账号有审批资格：展示允许 / 拒绝按钮，提交时调用审批中心决定接口并立即结束；
- 当前账号无审批资格：只提示需要管理员审批，按钮保持隐藏；
- 管理员在聊天页处理成功后，原 assistant 气泡展示“审批已提交，Agent 正在后台继续执行”；
  完整回答由后端会话状态保存，重新打开历史会话可查看。

`useChat.ts` 新增 `approveAsAdministrator()`：

1. 校验当前账号具备审批资格；
2. 调用 `platformGovernanceApi.decideToolApproval`；
3. 成功清空当前确认状态并释放输入框；
4. 失败时保留待确认状态，允许用户修正后重试。

`SELF` 工单保持原行为：申请人确认后仍通过 SSE 把 Agent 的后续回答流回当前聊天窗口。

## 涉及文件

- `src/lib/auth.ts`
- `src/api/platformGovernance.ts`
- `src/features/chat/model.ts`
- `src/features/chat/useChat.ts`
- `src/pages/ChatPage.vue`
- `src/pages/ToolApprovalsPage.vue`

## 验收点

1. 审批页面点击“提交审批并后台执行”后，请求立即结束，不出现长时间转圈；
2. 处理后的工单仍保留在“已处理”和“全部”列表中，刷新、重新进入页面都不消失；
3. 管理员在聊天页收到 `ADMIN` 工单时可以直接允许或拒绝，普通用户没有按钮；
4. 后台恢复失败时，审批历史中能看到具体失败原因。
