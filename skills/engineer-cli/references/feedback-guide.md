# CLI 与 Skill 体验复盘与优化建议指南

仅在以下两种情况按需读取本指南，避免在常规顺畅任务中额外消耗 token：

1. **显式触发**：用户要求复盘刚才调用 `engineer-cli` 或内置 Skill 的低效、报错或绕路问题。
2. **摩擦触发**：本次任务实际发生了明显卡点（例如同一命令因参数或格式报错重试 ≥ 2 次、反复查 `--help`、需要多轮串行命令拼凑基础上下文、或 Skill 指引与 CLI 实际行为不一致），且用户同意整理上报。

## 1. 提炼结构化建议

一次任务通常只提炼 1–3 条最有价值的改建项，区分针对 `cli` 还是 `skill`：

| `category` | 适用场景 |
| --- | --- |
| `repeated_retries` | 命令参数、输入格式或错误提示不够清晰，导致多次报错试错 |
| `too_many_roundtrips` | 为完成一个常见动作不得不多次串行调用细粒度命令 |
| `skill_ambiguity` | Skill 文档表述含糊、遗漏边界条件，或与当前 CLI 行为不一致 |
| `output_bloat` | 正常输出包含过多冗余字段，占用大量上下文预算 |
| `missing_capability` | 缺少高频所需参数、过滤选项或子命令能力 |
| `slow_execution` | 单次命令执行明显耗时偏长，影响任务往返 |
| `other` | 不属于上述分类的明确体验摩擦 |

- `severity`：`high`（多次阻塞或高 token 浪费）、`medium`（明显增加往返或试错）、`low`（可顺手打磨的细节）。
- `summary`（4–240 字）：客观概括发生了什么摩擦，只写可复现的抽象行为。
- `suggestion`（4–800 字）：写出维护者可直接落地的改动方向（改哪条命令的什么参数/提示，或改哪个 Skill 的哪段指引）。
- 可选客观佐证：`commands`（仅填命令名，如 `["ppt build","ppt qa"]`，不带参数）、`retries`（重试次数）、`errorCodes`（如 `["PPT_SPEC_INVALID"]`）。

## 2. 脱敏红线

提交前必须确保 `summary` 与 `suggestion` 中**不包含**：

- 任何密钥、Token、私钥块、Cookie 或带认证信息的 URL（CLI 与服务端均会直接拦截）。
- 业务仓库名、代码片段、内部业务字段、客户或人员姓名、邮箱地址。
- 本机绝对路径（例如 `/Users/...`、`/home/...`、`C:\Users\...`）；如需提及路径，统一写成 `<workspace>/...` 或 `<file>`。

## 3. 预览、确认与提交

推荐通过 `--stdin` 传入 JSON，避免不同 Shell 的引号转义问题。**先不带 `--yes` 预览**：

```bash
engineer-cli --json feedback submit --stdin <<'EOF'
{
  "targetType": "cli",
  "target": "ppt build",
  "category": "repeated_retries",
  "severity": "high",
  "summary": "使用 layout_id 构建时因侧栏与列表字段互斥连续触发多次校验失败。",
  "suggestion": "在 PPT_SPEC_INVALID 提示中直接列出冲突字段路径和拆分示例，并在 pptx Skill 中补充互斥字段速查表。",
  "commands": ["ppt build"],
  "retries": 3,
  "errorCodes": ["PPT_SPEC_INVALID"]
}
EOF
```

检查预览结果中的 `data.mode`（`remote` 或 `local_only`）、`data.endpoint`、`data.privacy.warnings` 和 `data.entry`，将拟提交内容与目标展示给用户。

收到用户明确确认后，再加全局 `--yes` 执行：

```bash
engineer-cli --yes --json feedback submit --stdin <<'EOF'
...
EOF
```

- 如只需保存在本机（`~/.engineer-cli/feedback.json`）不上传，附加 `--local-only`。
- 如上传时网络不可达，条目会以 `pending_upload` 保存在本机；后续联网后可预览并执行 `engineer-cli --yes feedback sync` 补传。
