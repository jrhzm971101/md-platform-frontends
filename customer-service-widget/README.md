# 全平台智能客服组件

共享 Vue 3 组件，挂载在以下应用根节点：

- `md-portal-homepage`
- `agent-contro-plane`
- `md-data-hub`
- `personnel-web`

## 能力

- 右下角悬浮机器人入口，桌面端为 390px 对话面板，移动端为贴底浮层。
- 直接调用 `POST /agent-platform/api/rag/answer`，固定使用 `AGENT` 模式。
- 服务端返回的 `sessionId` 会进入下一条请求，支持 Agent 多轮上下文。
- 对话消息、`sessionId`、实际 Agent 按登录用户写入 `sessionStorage`；关闭浏览器标签
  或会话失效后清理，降低内部回答长期留存风险。
- 展示本轮知识库引用；回答支持 Markdown、停止生成、失败重试和新对话。
- 接口遇到 401 时先尝试刷新票并单次重放原请求；刷新失败后清理登录票与客服记录，
  跳转统一登录页并携带当前地址回跳。
- 未指定 Agent 时，从 `/api/agents/options` 优先选择 `rag/customer/knowledge/doc`
  相关 Agent，否则使用首个已装配 Agent。

## 配置

可选环境变量：

```text
VITE_AGENT_API_BASE=/agent-platform
VITE_RAG_ASSISTANT_AGENT_ID=your_customer_service_agent
```

推荐生产环境显式配置 `VITE_RAG_ASSISTANT_AGENT_ID`，避免自动选择到不合适的 Agent。

## 接入

```vue
<script setup lang="ts">
import { CustomerServiceWidget } from '@md/customer-service-widget';
</script>

<template>
  <router-view />
  <CustomerServiceWidget platform-name="统一门户" />
</template>
```

本地 `data` 和 `personnel` 的 Vite 配置已增加 `/agent-platform/**` 到网关的代理；
其余应用原有代理已覆盖该路径。
