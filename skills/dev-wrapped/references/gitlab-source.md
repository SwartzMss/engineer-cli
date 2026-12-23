# Git 与 GitLab 采集指南（一期基线数据源）

一期工作流围绕工程师最容易立即拿到的两份数据：**本地 Git 仓库**（零配置、离线可用）与 **GitLab 只读 API**（补全 MR、Code Review 搭子与 GitLab Issue）。

## 1. 本地 Git 采集（`scripts/collect-git.mjs`）

### 常用命令

```bash
# 单仓扫描（自动从 git config user.email / user.name 识别作者）
node scripts/collect-git.mjs \
  --repo /path/to/repo-a \
  --since 2026-01-01 --until 2026-12-31 \
  --out .wrapped/source-git.json

# 多仓合并扫描 + 显式指定多个作者身份（换过邮箱或大小写不一致时）
node scripts/collect-git.mjs \
  --repo /path/to/repo-a \
  --repo /path/to/repo-b \
  --author "alice@company.com" \
  --author "alice.personal@outlook.com" \
  --since 2026-01-01 --until 2026-12-31 \
  --out .wrapped/source-git.json
```

### 参数说明

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `--repo <path>` | 是（可重复） | 本地 Git 仓库路径 |
| `--since <YYYY-MM-DD>` | 否 | 起始日期，默认当年 `01-01` |
| `--until <YYYY-MM-DD>` | 否 | 截止日期，默认今天 |
| `--author <pattern>` | 否（可重复） | 匹配作者邮箱或姓名（不区分大小写子串）；不传时自动读取仓库 `git config user.email` 与 `user.name` |
| `--all-authors` | 否 | 不过滤作者，采集仓库周期内全部提交（适用于单人仓库或测试） |
| `--include-merges` | 否 | 默认过滤合并提交（`--no-merges`），传入后保留但标记 `isMerge: true` |
| `--out <path>` | 否 | 输出 JSON 路径；不传则输出到 stdout |

### 常见排障

- **扫出来提交数为 0**：多半是公司仓库里配置的邮箱和全局 `git config` 不一致。先执行 `git -C <repo> shortlog -sne --since=2026-01-01` 确认自己实际使用的邮箱，再用 `--author` 传入。
- **单仓库浅克隆（`--depth 1`）**：脚本会检测到 commit 数量极少并在 `warnings` 中提示；请对完整历史克隆执行扫描。

## 2. GitLab 只读 API 采集（`scripts/collect-gitlab.mjs`）

### 前置准备（最小权限原则）

在 GitLab 个人设置创建一个**只读 Personal Access Token**（仅勾选 `read_api` 权限即可），并通过环境变量注入，**不要直接写在命令行里**：

```powershell
# PowerShell
$env:GITLAB_TOKEN = "glpat-xxxxxxxx"
node scripts/collect-gitlab.mjs `
  --base-url "https://gitlab.internal.example.com" `
  --since 2026-01-01 --until 2026-12-31 `
  --out .wrapped/source-gitlab.json
```

```bash
# Bash / Zsh
export GITLAB_TOKEN="glpat-xxxxxxxx"
node scripts/collect-gitlab.mjs \
  --base-url "https://gitlab.internal.example.com" \
  --since 2026-01-01 --until 2026-12-31 \
  --out .wrapped/source-gitlab.json
```

### 内网自签证书处理

如果内网 GitLab 使用企业私有 CA 证书，请使用 Node.js 标准环境变量加载企业根证书，而不是关闭 TLS 校验：

```bash
export NODE_EXTRA_CA_CERTS="/path/to/company-root-ca.pem"
```

### 采集范围与限流保护

脚本仅发起只读 `GET` 请求，默认采集：

1. 当前认证用户基本信息（`GET /api/v4/user`）或指定 `--username`。
2. 周期内本人发起的 MR（`GET /api/v4/merge_requests?scope=created_by_me`）。
3. 周期内本人作为 Reviewer 参与评审的 MR（`GET /api/v4/merge_requests?scope=all&reviewer_username=...`）。
4. 对 Top MR（默认上限 `--max-detail-mrs 25`）拉取审批人（`/approvals`）与讨论数（`/notes`），用于计算「年度并肩搭子」和「最激烈讨论 MR」。
5. 周期内指派给本人的 GitLab Issues（`GET /api/v4/issues?scope=assigned_to_me`），直接映射为统一 `issues[]` 结构。

### 参数说明

| 参数 | 必填 | 说明 |
| --- | --- | --- |
| `--base-url <url>` | 是（或环境变量 `GITLAB_BASE_URL`） | GitLab 根地址（如 `https://gitlab.com` 或内网地址） |
| `--token-env <ENV_NAME>` | 否 | 指定读取 Token 的环境变量名，默认依次尝试 `GITLAB_TOKEN`、`GITLAB_PRIVATE_TOKEN` |
| `--username <handle>` | 否 | 查询指定用户名；不传则自动使用 Token 对应的当前用户 |
| `--project <id-or-path>` | 否（可重复） | 仅采集指定项目（项目 ID 或 `group/repo`） |
| `--since` / `--until` | 否 | 周期起止日期（`YYYY-MM-DD`） |
| `--max-pages <n>` | 否 | 单个列表接口最大翻页数，默认 `10`（每页 100 条） |
| `--max-detail-mrs <n>` | 否 | 拉取审批/评论详情的 MR 上限，默认 `25`，设为 `0` 可跳过详情加速采集 |
| `--out <path>` | 否 | 输出 JSON 路径 |

### 降级策略

- **没有 Token 或完全离线**：直接跳过 `collect-gitlab.mjs`，只传 `source-git.json` 给 `aggregate-recap.mjs`。卡片仍然完整可用，仅协作搭子与 MR 模块会优雅隐藏或标明待接入。
- **如果已有 `glab` CLI 或公司内网封装的 GitLab 命令**：也可以让 Agent 调用现有只读工具查询后，整理成符合 [统一数据契约](data-schema.md) 的 JSON 文件再送入 `aggregate-recap.mjs`。
