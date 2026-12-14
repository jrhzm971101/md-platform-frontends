# Agent 工具审批人模式前端改造

日期：2026-12-13

## 权限规则页

`ASK` 规则新增“确认人”：

- 本人确认（`SELF`）；
- 管理员审批（`ADMIN`）。

列表、详情和编辑表单都会展示该字段。切换到 `ALLOW` 或 `DENY` 后不再提交审批模式。

## 对话页

确认帧新增 `approvalMode`：

- `SELF`：保持原有逐工具允许 / 拒绝交互；
- `ADMIN`：隐藏本人允许、拒绝操作，展示“需要管理员审批”，请求进入管理员审批列表。

申请人可以关闭管理员审批提示，但不能自行处理该工单。

## 工具审批页

审批中心只展示 `ADMIN` 工单，并在列表与详情中显示“确认人=管理员审批”。

## 验证

```text
npm run typecheck -w agent-control-plane-console
passed

npm run test -w agent-control-plane-console -- \
  src/features/chat/useChat.test.ts \
  src/pages/routes.smoke.test.ts
125 tests passed
```
