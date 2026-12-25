# 本地调用频率限制

用于阻止 Agent 在短时间内反复启动同一条命令。终端、IDE 和 Agent 使用相同规则。计数范围为本机当前系统用户，其他电脑、其他用户和已经生成的离线 HTML 不受影响。一次 CLI 调用内部的多次 HTTP 请求只计一次。

## 配置

在用户主目录的 `.engineer-cli` 下新建 UTF-8 编码的 `rate-limit.json`。Windows 路径为 `%USERPROFILE%\.engineer-cli\rate-limit.json`。保存后下次调用生效，无需重启。

```json
{
  "enabled": true,
  "windowSeconds": 60,
  "limit": 10,
  "domains": { "ppt": 20 },
  "commands": { "ppt build": 3, "ppt inspect": 15 }
}
```

| 字段 | 省略时 | 含义 |
| --- | --- | --- |
| enabled | true | 设为 false 暂停限流，已有记录自然过期 |
| windowSeconds | 60 | 所有规则共用的滑动窗口，1 到 86400 的整数 |
| limit | 10 | 每条命令各自的默认次数上限 |
| domains | 空 | 按顶层域名设置域内全部命令的共享上限 |
| commands | 空 | 按完整命令名覆盖该命令的默认上限 |

次数必须是正整数。用 `engineer-cli --json system capabilities` 查看 `data.commands[].name`，复制完整名称，不带程序名、参数或通配符。域名为首个单词。格式正确但不存在的名称不会匹配。删除配置文件可恢复默认值。设置了非空环境变量 `CI` 且没有配置文件时跳过限流，CI 或 Agent 中可创建内容为 `{}` 的文件显式启用默认规则。

上例中，若最近 60 秒已执行 3 次 `ppt build`、15 次 `ppt inspect`，则 `ppt qa` 还可执行 2 次。换输入文件仍算同一条命令。域总量不会影响 `review prepare`。只想调一条命令时，整个文件写成 `{"commands":{"ppt build":3}}` 即可。

## 计数和失败处理

- 帮助、版本查询、system 和 skills 域、全局 `--dry-run` 和未确认的写操作预览不计数。其余命令在进入处理函数前计数，业务执行失败也占一次，防止错误重试循环。
- 域和子命令同时受限时，等待两者都能放行的时间。拒绝不占次数，CLI 不自动等待或重试。多个进程争用文件锁超时会返回 `STATE_BUSY`。
- 超限退出码为 1。文本模式显示等待秒数。JSON 模式的 `error` 字段示例如下，Agent 应至少等待指定秒数，不要立即重试或改参数绕过限制。

```json
{
  "code": "RATE_LIMIT_EXCEEDED",
  "message": "调用频率过高（ppt build）。",
  "hint": "请至少等待 32 秒后再试。",
  "retryable": true,
  "details": {
    "scope": "ppt build",
    "limit": 3,
    "windowSeconds": 60,
    "remaining": 0,
    "retryAfterSeconds": 32
  }
}
```

- 计数文件 `~/.engineer-cli/rate-limit-state.json` 只存命令名和时间戳。读写由文件锁保护，下一次放行时清理过期记录。加长窗口无法恢复已清理的记录。文件损坏时重新计数。配置格式错误返回 `RATE_LIMIT_CONFIG_INVALID`（退出码 2），修正配置后再试。

## 快速验证

使用临时用户目录避免干扰日常计数。下面的 Bash 示例中，第二次命令会被拒绝，5 秒后可再次执行。

```bash
(
  export HOME="$(mktemp -d)"
  mkdir -p "$HOME/.engineer-cli"
  echo '{"windowSeconds":5,"commands":{"personality questions":1}}' > "$HOME/.engineer-cli/rate-limit.json"
  engineer-cli --json personality questions --quick > /dev/null
  engineer-cli --json personality questions
  sleep 5
  engineer-cli --json personality questions --quick > /dev/null
)
```
