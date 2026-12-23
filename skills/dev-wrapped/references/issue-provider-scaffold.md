# 问题单与外部数据源扩展脚手架

本 Skill 预先为**公司内部问题单系统**（如 Jira、禅道、飞书项目、TAPD、Bugzilla、自研问题单 CLI）预留了标准插槽。接入新平台时，**无需改动聚合器、人设引擎或任何卡片模板**，只需提供一个轻量适配器输出统一 Provider JSON 即可。

## 1. 接入方式（三步完成）

1. **参考标准样例**：查看 [问题单 Provider 样例](../assets/sample-issue-provider.json)。
2. **编写只读导出或转换器**：
   - **方案 A（内网 CLI 已封装问题单命令）**：执行内网 CLI（如 `engineer-cli --json ticket list --mine --since 2026-01-01`），用一段轻脚本把返回结果映射为下方 `issues[]` 字段，落盘到 `.wrapped/source-issues.json`。
   - **方案 B（新增独立采集脚本）**：在 `scripts/` 下新增 `collect-<platform>.mjs`（例如 `collect-jira.mjs`、`collect-ticket.mjs`），遵循与 `collect-gitlab.mjs` 相同的参数约定（`--since`、`--until`、`--out`，凭证仅走环境变量）。
3. **直接并入聚合**：在 `aggregate-recap.mjs` 中多传一个 `--input .wrapped/source-issues.json`。

## 2. 推荐字段映射表

| 统一字段 | 推荐取值 / 格式 | 常见平台对应字段 |
| --- | --- | --- |
| `id` / `key` | 唯一 ID / 单号 | Jira `key`（`PROJ-123`）、禅道 `#456`、飞书单号 |
| `project` | 项目/产品线名称 | 项目名、模块名、产品线 |
| `title` | 标题 | Summary / 标题 |
| `type` | `bug` / `incident` / `feature` / `task` / `other` | Defect→`bug`、线上故障→`incident`、需求→`feature` |
| `severity` | `critical` / `high` / `medium` / `low` / `unknown` | P0/Blocker→`critical`、P1/Major→`high`、P2→`medium` |
| `status` | `resolved` / `closed` / `open` / `in_progress` | 已解决/已关闭/已验证→`resolved` 或 `closed` |
| `createdAt` | ISO 8601 时间戳 | 创建时间 / 指派时间 |
| `resolvedAt` | ISO 8601 时间戳或 `null` | 修复完成时间 / 关闭时间 |
| `reopenCount` | 非负整数 | 打回次数 / Reopen 次数 |
| `commentCount` | 非负整数 | 备注/评论/流转记录条数 |
| `linkedCommits` | 提交 SHA 数组 | 关联提交（或通过 commit message 中的单号正则自动反推） |
| `linkedMrs` | MR 编号数组 | 关联 MR/PR |
| `collaborators` | 协作者名称数组 | 提单测试、复核人、协助定位的同事 |

## 3. 接入后自动解锁的情绪价值模块

一旦传入包含 `issues[]` 的 Provider JSON，`aggregate-recap.mjs` 会自动升级以下维度：

1. **「年度宿敌 / 终极硬骨头」升级**：按 `耗时天数 + 重开次数×4 + 关联提交数×1.5 + 评论数×0.5 + 严重度权重` 自动选出全年最磨人的那张问题单，生成专属“Boss 战”故事卡。
2. **「排雷力」真实化**：RPG 角色面板的 `bugHunting` 指标从 Git `fix:` 提交估算切换为真实问题单解决量与高优（`critical`/`high`）占比。
3. **「跨源年度搭子」**：合并 GitLab MR 评审关系与问题单协作关系，找出真正和你一起扛过硬仗的战友（比如常帮你复现验证的测试或联调搭档）。
4. **「成就徽章自动激活」**：解锁 `高优排雷手`（解决 P0/P1 问题单）、`硬骨头终结者`（攻克长周期或多次重开疑难单）等专属徽章。
5. **「述职草稿增强」**：`perf-summary.md` 自动增加「重点疑难问题攻关」清单，方便年底直接提炼到述职材料里。

## 4. Commit 单号自动关联（跨源联动）

即使外部问题单系统没有直接提供 `linkedCommits`，只要 `issues[].key`（例如 `TBOX-1042`）出现在 Git 提交消息中，`aggregate-recap.mjs` 也会在聚合阶段自动执行大小写不敏感匹配，将对应提交关联到该问题单下。

## 5. 未来可继续扩展的 Provider 方向

同样遵循 `source-*.json` 契约，后续还可按需扩展：

- **Code Review 历史**（复用 `engineer-cli review` 产出的本地评审记录，统计“替团队拦下多少高危缺陷”）
- **CI / Jenkins 构建记录**（统计全年绿灯率、最惊险的一次红转绿修复）
- **文档 / Wiki / 飞书协作**（统计知识沉淀与跨团队答疑贡献）
