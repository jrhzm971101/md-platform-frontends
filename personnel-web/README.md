# personnel-web

Personnel 管理端，只维护全局用户、平台成员、平台角色和平台权限。

## 边界

- 不包含登录页；未登录时跳转门户 `/login`。
- 只复用门户写入的 `md.token`、`md.refresh` 和 `md.user`。
- 不维护 Agent、工具、数据资源等业务元数据。
- 通过 `/personnel/` 部署，和门户保持同源，避免跨域传递令牌。

## 本地运行

推荐从 `md-platform-frontends` 根目录启动所有应用：

```powershell
npm run dev
```

统一入口：

```text
http://localhost:5274/personnel/
```

也可以单独执行：

```powershell
npm run dev -w md-personnel-web
```

单独启动时访问 `http://localhost:5276/personnel/`，后端接口默认代理到
`http://localhost:9090`。独立访问不能完成登录，需要先在门户建立共享会话。

## 页面

- `/personnel/users`：用户、平台成员和成员角色。
- `/personnel/roles`：平台角色与权限组合。
- `/personnel/permissions`：平台权限目录。
