# engineer-cli 每日更新检查与使用统计

TypeScript 负责调度，SQLite 保存按日汇总。每 24 小时检查一次新版，升级成功时推送使用汇总，另设 24 小时兜底。两种推送共用一个发送入口。

## 调度规则

采用滚动 24 小时。由到期后的首次有效 CLI 调用触发，无需常驻进程。闲置期间不联网，恢复使用时只执行一轮，不补跑错过的天数。帮助、版本、遥测管理、参数解析失败、显式 --dry-run 和 CI 不触发自动调度。显式 system update 预览只执行用户请求的查询，不触发上报。

1. **检查更新**。首次有效调用即可检查，以后距上次检查尝试满 24 小时再查。检查前原子记录时间，网络失败也不逐条重试。检查状态独立于遥测配置，关闭遥测仍可检查。手动 system update 不受间隔限制，已实际查询时复用结果并刷新检查时间。默认仅检查。确认开启自动安装后，复用 system update 的全局目录校验、安装锁和版本核验。
2. **每日兜底**。开启统计后，第一条有效计数开启 24 小时窗口。此后以上次发送尝试为起点。窗口到期且有待发数据时发送，即使没有新版、查询失败或安装失败也照常判断。没有数据不发空请求。检查更新和上报分别计时，不能因其中一项失败或未到期而跳过另一项。
3. **升级优先**。先完成本轮更新判断，再统一决定是否发送。手动或自动升级经版本核验返回 `updated === true` 时，有待发数据就立即发送，不受 24 小时限制。两种条件同时满足只发一次，原因记为 upgrade。仅兜底到期记为 daily。更新 TRAE Skill 或从 CLI 外部升级不会触发 upgrade。
4. **防重复**。检查和发送各用独立的跨进程互斥机制，获得锁后复查时间。发送前在 SQLite 短事务中领取批次、设置有过期时间的发送租约并记录尝试时间，网络结束后释放租约。成功另记确认时间。失败保留数据，下次升级成功或距本次尝试满 24 小时再试。升级推送也重置兜底窗口。

例如，周一 09:00 首次使用并检查更新，周二 09:15 再运行时检查并发送一次日汇总。周二 15:00 手动升级成功且有新增计数，立即再发一次。此后若无升级，最早周三 15:00 再发送。一天内可能有多次升级推送，兜底最多每 24 小时一次。

## 用户控制

使用统计和自动安装分别开启。设置命令去掉 --yes 可预览。Agent 不代替用户同意。

```sh
engineer-cli --json system auto-update status
engineer-cli --yes system auto-update enable
engineer-cli --yes system auto-update check-only
engineer-cli --yes system auto-update disable
engineer-cli --json system telemetry status
engineer-cli --yes system telemetry enable --endpoint http://127.0.0.1:8787/v1/usage
engineer-cli --yes system telemetry disable
```

status 显示开关、生效原因、接收域名、待发量和上次成功时间。开启前披露字段、接收方、发送时机与保留期。确认开启后生成随机 UUID，跨项目和版本复用。关闭时停止采集并清除本地 ID、计数和待发批次。CI、DO_NOT_TRACK=1、ENGINEER_CLI_TELEMETRY=0、配置损坏或未配置接收地址时均不采集、不发送。发送前复查开关。

## 本地实现

- 在 src/cli/commands/execute.ts 的 attachAction 统一出口按已注册的 metadata.name 计数。禁止读取原始 argv、偏好、路径、项目、凭据、错误原文和完整输出。只把白名单字段传给统计模块。
- 使用 ~/.engineer-cli/telemetry.sqlite，权限限当前用户。counts 按 UTC 使用日、运行版本、命令、结果、实际变化分组，复合主键配合 UPSERT 累加次数。结果区分 success、preview、error。仅确认安装成功且 installed 数组非空时将 skills install 记为 changed，全部跳过记为 unchanged，其他情况记为 na。
- 使用短事务，锁冲突或存储故障时放弃本次计数。关闭状态不创建库。仓库最低支持 Node.js 18.19.0，[内置 node:sqlite](https://nodejs.org/api/sqlite.html) 从 22.5.0 才提供。客户端使用 sql.js 的 WebAssembly 构建，无需原生安装脚本。服务端使用 Node.js 24 或更高版本。
- 在更新前加载所需模块，关闭数据库连接，避免安装过程中再从被替换的包目录动态导入。src/runtime/update.ts 完成安装校验并释放升级锁后，由调用方检查 updated === true，将结果交给统一的 flush，由它同时判断升级和兜底条件。遥测失败不得改变业务输出、退出码或升级结果。

## 一次推送的内容

```json
{
  "schema": 1,
  "trigger": "upgrade",
  "environment_id": "321db1b9-690d-4afe-b13a-d88d008408ca",
  "batches": [{
    "batch_id": "24994937-34e6-46a1-b993-4842b4d408aa",
    "platform": "win32",
    "counts": [
      {"day":"2026-12-18","version":"0.1.0","command":"skills list","result":"success","effect":"na","count":12},
      {"day":"2026-12-18","version":"0.1.0","command":"skills install","result":"success","effect":"changed","count":1}
    ]
  }]
}
```

trigger 描述本次请求的触发原因，重发时允许改变。批次内容保持不变，version 始终记录命令执行时的版本。

1. 在文件锁内为未封存计数分配固定 batch_id，原子替换数据库快照。并发新增计数留到下次。网络请求不持有数据库锁。
2. 将旧批次和新批次合并为一次 POST /v1/usage，最旧优先。每批最多 128 行，每次请求最多 256 KiB，超出的批次等待下一次推送。仅保留近 90 天数据，过期清理按使用日执行，封存批次按单日划分。请求总超时 2 秒，禁止重定向，网络故障不即时重试，鉴权过期时允许恢复后重发一次。
3. 只有收到整次请求已持久化的确认才删除对应批次。超时或断网就保留原批次和 ID，等下一次升级或每日兜底再试。接收方按环境 ID 与批次 ID 联合去重，避免已入库但响应丢失时重复累计。
4. 跨用户统计需要一个接收地址。仓库提供 TypeScript 接收服务和单机 SQLite。校验大小、版本、日期、枚举和正整数计数，事务内登记批次并写入汇总，提交后才确认。仅保存环境 ID 的服务端带密钥摘要，去重记录覆盖整个重传窗口。上线前明确服务端留存期及访问权限。

## 注册和后台鉴权

- 开启统计时，CLI 向同源 POST /v1/register 提交随机环境 UUID 和 32 字节随机注册值。首次响应丢失时可用相同注册值恢复凭证。服务端用独立用途的 HMAC 派生 32 字节 Token，只存 Token 哈希及环境摘要。客户端收到后清除注册值，将 Token 存入本地 SQLite，依靠操作系统账户权限保护。不要记录请求体、Authorization 或 Cookie。
- POST /v1/usage 和 POST /v1/token/refresh 需要与环境匹配的 Bearer Token。有效期 90 天，剩余 14 天内在下次推送前续期。服务端拒绝过期或无效凭证（401）、环境不匹配和已吊销凭证（403）。已启用的旧配置会在首次推送时补注册。新客户端通过 X-Engineer-Recovery: 1 在注册或续期时领取独立的长期恢复凭证，存入同一本地数据库。过期后显示 recovery_pending，下次推送使用恢复凭证调用 POST /v1/token/recover 换发 Token，保留原环境编号，旧 Token 失效。管理员停用期间上报、注册、续期和恢复均返回 423。旧客户端升级后会在下次推送时用有效 Token 补领恢复凭证。已过期且没有恢复凭证时停止采集，需要手动关闭再开启，原待发数据会被清除。用户主动执行 system telemetry disable 会清除本机身份和计数，之后无法自动恢复。
- 每分钟每个直连地址默认最多注册 60 次（USAGE_REGISTER_RPM），每个环境默认最多调用 30 次（USAGE_TOKEN_RPM），后台登录每分钟共 6 次，超限返回 429。限流状态在进程内。反向代理后的客户端共享代理地址限额，网关应另外实施限流。公开注册不能证明客户端来自官方发行包，重新注册新的环境仍有可能。
- 能访问后台的浏览器通过 GET /stats 和 /growth 可免登录读取聚合数据，不能查看单个环境或操作凭证。首次进入环境管理时用当前系统用户主目录下的 .engineer-cli/admin-setup-8788.txt 完成密码设置，成功后删除文件。密码以加盐 scrypt 摘要保存。POST /admin/login 签发 8 小时 HttpOnly、SameSite=Strict 的会话 Cookie。写请求需同源并含 X-Engineer-Dashboard: 1。POST /admin/logout 注销会话。重启后台后需要重新登录。
- 登录后通过 GET /admin/installations 查看环境编号、状态及注册和上报时间，管理员通过 POST /admin/pause 和 POST /admin/resume 提交环境编号 id，停用或恢复统计。旧版 /admin/revoke 已移除，以前永久吊销的环境不允许恢复。注册记录不随 90 天明细自动删除。GET /admin/stats 和 /admin/growth 需要有效管理员会话。
- 停用后接收端立即拒收该环境的上报。客户端在下次联系时获知，status 显示 registration=paused、active=false。此时丢弃所有本地待发计数（含尚未送达的早期数据），停止采集，保留环境编号和恢复凭证。已入库历史不变。若停用和恢复均发生在客户端离线期间，客户端可能没有收到停用通知。
- 已获知停用的 CLI 每满 24 小时随下一次业务调用检查一次，无常驻任务。检查仅携带环境 ID 和恢复凭证，不发命令数据，网络失败后等下一周期重试。管理员恢复后，检查成功时换发新 Token，沿用原环境编号，从后续命令开始重新计数。旧客户端需升级才能使用此机制。
- 先备份数据库，先升级接收端，再升级 CLI。两端启动时自动建表。接收端的 USAGE_SECRET 需要持久保存，同一实例重启时复用，变更会导致旧凭证无法关联到原环境。

## 启动接收服务

在仓库根目录使用 Node.js 24+。服务端单独构建，不随 CLI npm 包分发。下面是 PowerShell 本机试运行示例。生产环境将 USAGE_SECRET 存入密钥管理系统并保持稳定，轮换会改变环境摘要，同一批次可能重新入账。

```powershell
npm install
npm run build:server
$env:USAGE_SECRET = node -p "require('node:crypto').randomBytes(32).toString('hex')"
$env:USAGE_DB = Join-Path $PWD 'usage.sqlite'
$env:PORT = '8787'
npm run start:services
```

默认仅监听 127.0.0.1。接收服务的 http://127.0.0.1:8787/v1/usage 可用 GET 查看状态，后台地址为 http://127.0.0.1:8788/ 。也可用 npm run start:server 和 npm run start:dashboard 分开启动，共用同一 USAGE_DB。数据库放在仅服务账号可读写的持久目录。启动时及每 24 小时清理一次，使用计数保留近 90 个 UTC 日，去重记录保留 92 天。

### 内网集中部署

将下面的示例 IP 换成服务器自己的内网地址，在上面的启动命令前设置。每次启动复用同一份 USAGE_SECRET，勿在重启时重新生成。

```powershell
$env:USAGE_HOST = '10.0.0.8'
$env:DASHBOARD_HOST = '10.0.0.8'
$env:DASHBOARD_PORT = '8788'
$env:DASHBOARD_ORIGIN = 'http://10.0.0.8:8788'
$env:USAGE_PUBLIC_ENDPOINT = 'http://10.0.0.8:8787/v1/usage'
```

两个监听地址可分别设置。使用 0.0.0.0 或 :: 时用防火墙限制来源，后台通配监听必须明确设置 DASHBOARD_ORIGIN。浏览器地址须与该来源一致，反向代理需保留 Host。USAGE_PUBLIC_ENDPOINT 供后台生成接入命令，不会改写客户端配置。仅向需要的网段开放接收端 POST /v1/register、/v1/usage、/v1/token/refresh 和 /v1/token/recover。HTTP 明文传输 Token、恢复凭证和后台登录信息，仅限受控网络。可让后台保留回环监听或通过 HTTPS 代理访问。关闭敏感日志。公开客户端提交的数据可伪造，只适合观察趋势。

CLI 启用时依次使用 --endpoint、ENGINEER_CLI_TELEMETRY_ENDPOINT、内置地址。本版内置地址留空，缺少地址时拒绝启用。已启用的环境保持原地址。HTTP 支持回环、私有 IPv4、IPv6 ULA 和 .internal 域名。其他内部 DNS 名称需用环境变量显式指定。公网 IP 需 HTTPS。

```powershell
$env:ENGINEER_CLI_TELEMETRY_ENDPOINT = 'http://10.0.0.8:8787/v1/usage'
engineer-cli system telemetry enable
engineer-cli --yes system telemetry enable
engineer-cli system telemetry status
```

POST /v1/usage 接收 application/json，事务提交返回 204，格式错误返回 400，超限返回 413，媒体类型错误返回 415，存储失败返回 503。

在服务端用 SQLite 客户端打开 USAGE_DB，查询活跃环境和命令覆盖面。

```sql
SELECT day, count(DISTINCT environment) AS active_environments
FROM daily_usage
WHERE result = 'success' AND command <> 'preferences list'
GROUP BY day ORDER BY day DESC;

SELECT command, sum(count) AS calls, count(DISTINCT environment) AS environments,
       sum(CASE WHEN result = 'error' THEN count ELSE 0 END) AS failures
FROM daily_usage GROUP BY command ORDER BY calls DESC;

SELECT day, sum(count) AS installs
FROM daily_usage WHERE command = 'skills install' AND effect = 'changed'
GROUP BY day ORDER BY day DESC;
```

## 增长分析

打开 http://127.0.0.1:8788/#growth 。按 UTC 使用日比较相邻的 7 天或 30 天，截止到前天。今天和昨天仍可在概览查看。最早记录未覆盖上期起点时隐藏环比，上期为零时不计算百分比。迟到上报会回补历史。

新增以保留窗口内首次成功的业务调用为准，排除 preferences list。累计从当前 90 天窗口起点算至对应周期末。早期记录过期后，老环境可能重新计为新增。留存用本期向前平移 7 天的首次活跃环境作为共同分母，分别统计第 1 天和第 7 天当天再次活跃的环境。命令次数包含预览和失败，净增为本期减上期。

## 数据能回答什么

按实际使用日统计，不能按上传日统计。按环境去重计算日活、周活和第 7 日留存，按命令汇总次数、失败率和实际 Skill 安装次数。活跃只计成功业务调用，排除预览和 Agent 初始化常用的 preferences list。最早收到的有效使用日可作为首次观测日，迟到批次需要回补历史。

**只覆盖自愿开启且成功上报的环境。** 无需升级也能上报。长期离线或只运行一次后不再使用的环境可能不可见。随机 ID 对应本地配置，无法精确统计自然人或 CLI 安装总数。

## 验收计划

使用临时调度状态、临时用户目录、模拟 Registry 和本地接收端，从真实 CLI 入口验证。

| 条件 | 预期 |
|---|---|
| 首次有效调用，随后 24 小时内再运行 100 次，无升级 | 共检查一次，不推送 |
| 满 24 小时，有数据，无新版或查询失败 | 检查一次，兜底一次 |
| 两项同时到期且升级成功 | 仅一次 upgrade 请求 |
| 窗口内手动升级成功，有新数据 | 立即推送并重置兜底窗口 |
| 闲置三天后多个进程同时启动 | 检查与兜底各至多一次 |
| 推送超时后再次运行普通命令 | 保留原批次，未到期不重发 |
| 统计关闭 | 不记录、不推送，仍可检查更新 |

另测响应丢失后重发去重、租约过期恢复、并发计数、数据过期和关闭清空。检查单行 JSON、stderr、退出码保持一致，在最低 Node.js 版本和 Windows 全局升级环境验证驱动兼容性。运行 npm run check。Node.js 24 以下会跳过使用内置 SQLite 的服务端测试。
