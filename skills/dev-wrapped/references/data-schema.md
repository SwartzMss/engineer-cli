# 统一数据契约与指标口径（Schema v1.0）

`dev-wrapped` 采用「多源采集 → 统一 Provider 协议 → 确定性聚合 → 文案注入 → 多皮肤渲染」五段式架构。只要任意新数据源输出符合本规范的 Provider JSON，即可零改造接入聚合器与全部卡片皮肤。

## 1. Provider 输入协议（`source-*.json`）

每个采集脚本输出一个独立的 JSON 文件，顶层结构如下：

```json
{
  "schemaVersion": "1.0",
  "sourceType": "git | gitlab | issues | custom",
  "sourceLabel": "本地 Git 仓库",
  "collectedAt": "2026-12-23T14:00:00.000Z",
  "period": { "since": "2026-01-01", "until": "2026-12-31" },
  "user": { "displayName": "Swartz", "handle": "swartz", "emails": ["dev@example.com"] },
  "commits": [],
  "mergeRequests": [],
  "reviewedMergeRequests": [],
  "issues": [],
  "warnings": []
}
```

四个数据列表均为可选数组，各采集器只填写自己拥有的部分：

### `commits[]`（主要由 `collect-git.mjs` 产出）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` / `shortId` | `string` | 完整与 7 位提交 SHA |
| `repo` | `string` | 仓库展示名（默认目录名或远端项目名） |
| `authorName` / `authorEmail` | `string` | 作者名与邮箱 |
| `timestamp` | `string` | 带作者原始时区偏移的 ISO 8601 时间（来自 `git log --format=%aI`） |
| `localDate` | `string` | 作者本地日期 `YYYY-MM-DD`（用于热力图、连续天数、最忙单日） |
| `localHour` | `number` | 作者本地小时 `0-23`（避免 UTC 偏移导致误判深夜加班） |
| `localWeekday` | `number` | 作者本地星期 `0-6`（`0` 为周日，`5` 为周五） |
| `additions` / `deletions` | `number` | 剔除锁文件/生成产物后的净增删行数 |
| `filesChanged` | `number` | 计入统计的改动文件数 |
| `filteredNoiseFiles` | `number` | 被过滤的噪音文件数（如 `package-lock.json`、`*.min.js`） |
| `extensions` | `Record<string, number>` | 按扩展名统计的变更文件次数（如 `.ts`、`.cpp`、`.md`） |
| `subject` | `string` | 提交首行摘要 |
| `bodyLength` | `number` | 正文字数 |
| `isMerge` | `boolean` | 是否为合并提交（父提交数 ≥ 2） |

### `mergeRequests[]` 与 `reviewedMergeRequests[]`（主要由 `collect-gitlab.mjs` 产出）

- `mergeRequests[]`（我发起的 MR）：`{ id, iid, project, title, state, createdAt, mergedAt, userNotesCount, labels[], reviewers[], approvedBy[] }`
- `reviewedMergeRequests[]`（我参与评审的 MR）：`{ id, iid, project, title, author, mergedAt, commentsGiven, approved }`

### `issues[]`（GitLab Issues 或后续公司问题单系统产出）

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `id` / `key` | `string` | 唯一标识与单号（如 `BUG-4821` 或 `#128`） |
| `project` | `string` | 所属项目/模块 |
| `title` | `string` | 问题单标题 |
| `type` | `string` | 建议归一化为 `bug` / `incident` / `feature` / `task` / `other` |
| `severity` | `string` | 建议归一化为 `critical` / `high` / `medium` / `low` / `unknown` |
| `status` | `string` | 建议归一化为 `resolved` / `closed` / `open` / `in_progress` |
| `createdAt` / `resolvedAt` | `string \| null` | 创建与解决时间（ISO 8601） |
| `reopenCount` | `number` | 重开/打回次数（硬骨头评分核心因子） |
| `commentCount` | `number` | 讨论/流转楼层数 |
| `linkedCommits` / `linkedMrs` | `string[]` | 关联的提交 SHA 或 MR ID（用于跨源识别） |
| `collaborators` | `string[]` | 共同处理/测试/提单协作者 |
| `labels` | `string[]` | 标签列表 |

## 2. 噪音过滤与抗失真规则

为了让情绪价值真实可信、不被脏数据毁掉，聚合层遵循以下口径：

1. **锁文件与生成产物剔除**：默认从增删行中排除 `package-lock.json`、`yarn.lock`、`pnpm-lock.yaml`、`Cargo.lock`、`go.sum`、`composer.lock`、`*.min.js`、`*.min.css`、`*.map`、`*.pb.go`、`*.pb.cc`、`*.pb.h`。
2. **Merge Commit 隔离**：合并提交默认不计入代码行波动与有效开发提交数（避免一次 merge 刷出十万行）。
3. **跨源去重**：若同时扫描了多个克隆自同一仓库的本地目录，按 `repo + id` 去重提交；MR 按 `project + iid` 去重；问题单按 `project + key` 去重。
4. **本地时区优先**：时段画像、深夜提交、周五下午提交均严格取作者本地时区，绝不按 UTC 粗暴切分。

## 3. 聚合产物（`recap.json`）核心结构

`aggregate-recap.mjs` 输出的 `recap.json` 是文案创作和渲染的唯一真相源：

- `meta`：周期、作者展示名（含 `safeName`）、是否开启严格脱敏（`strictSafe`）、数据源清单与计数。
- `summary`：核心汇总指标（提交数、活跃天数、仓数、净增删、删改比、MR 数、评审数、问题单解决数、高优排雷数）。
- `rhythm`：时段画像、24 小时/4 时段分布、周内分布、12 个月趋势、全年热力图、最长连续提交、最长安静留白期、最忙一天、周五下午提交数、深夜高光提交。
- `codeStyle`：平均单次提交规模、代码风格标签、Top 语言/文件类型、Commit 高频意图词、Top 仓库占比（含脱敏代称）。
- `commitSoul`：年度最短提交、最长提交、情绪/状态词统计。
- `collaboration`：是否具备协作数据、年度并肩搭子排行（聚合 MR 互相 Review 与问题单协作）。
- `bossFight`：年度硬骨头事件（有 `issues[]` 时按耗时 × 讨论数 × 重开数 × 关联提交 × 严重度综合评选；无问题单时自动降级到 GitLab 讨论最激烈的 MR 或本地 Git 最密集的连续提交战役）。
- `rpgStats`：五维能力值（0–100）：`delivery`（交付力）、`bugHunting`（排雷力）、`refactoring`（重构力）、`resilience`（抗压力）、`teamwork`（协作力），附计算透明说明。
- `persona` & `achievements[]`：确定性规则生成的人设称号与 4–6 枚稀有度成就（`SSR` / `SR` / `R`），可被 `narrative.json` 覆盖或润色。
- `character`（可选）：启用内置系列（`--cast all` 额外提供 `series`、`battle` 和 `teamwork`） 或 `--persona-pack` 时生成的角色画像对象（`id`、`name`、`alias`、`codename`、`roleTitle`、`rarity`、`matchScore`、`runnerUp`、`matchReasons`、`safeMatchReasons`、`quote`、`emblemId`、`palette`、`avatarDataUri`）；未启用时为 `null`，详见 [英雄角色画像指南](character-cast.md)。
