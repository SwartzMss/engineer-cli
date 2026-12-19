# 变更记录

## 未发布

- 使用统计改为按环境自动注册和 Bearer 鉴权。新接收端拒绝旧客户端的无凭证上报，请同步升级。后台首次启动需设置 admin 密码，原 /stats 与 /growth 接口停用，改用登录后的 /admin/stats 和 /admin/growth。

- 统计后台新增增长分析，可比较两个周期的活跃环境、首次活跃环境、命令增减和查看次日及第 7 日留存，无需更改 CLI 配置。

- 新增本机统计后台，可查看活跃环境、命令排行、执行结果、系统和版本分布。运行 npm run start:dashboard 启动。

- npm 全局安装默认每 24 小时随命令检查一次更新。用 `system auto-update enable` 开启自动安装，用 `disable` 停止自动检查。设置变更需加 `--yes` 确认。
- 新增默认关闭的 `system telemetry` 和独立的 TypeScript + SQLite 接收服务。开启后，成功升级或每日到期时批量上报。原有命令 JSON 和退出码保持不变。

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
