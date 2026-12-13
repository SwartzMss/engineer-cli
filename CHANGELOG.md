# 变更记录

## 未发布

- 新增 `preferences list/add/edit/remove`。Skill 首次启用时读取本机个人协作偏好，可在不同仓库与 IDE 中复用。
- GitLab、Jenkins 和 GDB 调试由 Agent 使用各自可用的工具处理。
- 更正总入口 Skill 的 JSON 说明，Agent 可以读取写操作的预览结果。
- `--timeout` 超出取值范围或格式错误时，CLI 会在执行请求前返回参数错误。
- 从源码链接运行 `system update` 时，CLI 会提示更新并重新构建源码，或改为安装 npm 包。
- 单个 TRAE Skill 的管理标记为 JSON `null` 时，将该 Skill 标记为冲突，并继续列出其他 Skill。

## 0.1.0

首次公开发布 `@swartzmss/engineer-cli`。

- 可使用 `system status` 查询 CLI 版本和本地运行环境。
- 随包提供 `engineer-cli` TRAE Skill，支持安装、更新和卸载。
- 可通过 `system update` 查询 npm 上的最新版本、查看变更记录和安装更新。
