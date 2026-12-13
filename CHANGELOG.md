# 变更记录

## 未发布

## 0.1.0

首次公开发布 `@swartzmss/engineer-cli`。

- `system status` 显示 CLI 版本和本机运行环境。
- `system update` 显示当前版本、npm 上的最新版本及变更记录链接。npm 全局安装支持预览并确认升级，从源码链接安装时会提示重新构建。可用 `--timeout` 设置更新请求超时。
- 随包提供 `engineer-cli` Skill。`skills list/install/update/uninstall` 支持 TRAE 全局和项目作用域。
- 使用 `preferences list/add/edit/remove` 管理个人协作偏好。Skill 在会话中首次启用时读取偏好，同一系统用户在本机切换仓库或 IDE 后仍可使用。
- 使用 `--json` 获取单行结构化结果。写操作默认预览，加 `--yes` 执行，`--dry-run` 优先。
