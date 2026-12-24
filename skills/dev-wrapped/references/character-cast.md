# 英雄角色画像与可插拔角色包（Character Cast）

`dev-wrapped` 支持在原有工程复盘卡片基础上叠加**角色画像**（7 个系列共 68 人 + 角色专属主题色 + 可选本地头像内嵌），同时支持外挂任意自定义 JSON 角色包。

> 口径说明：角色匹配与契合度为基于聚合指标的**娱乐向个人画像**，用于增强情绪价值与分享趣味，**不是**能力评估或绩效考核口径。

## 跨系列匹配与指定角色

在技能目录运行以下示例。已有汇总文件可以直接重新渲染。

```bash
node scripts/render-card.mjs --recap .wrapped/recap.json --cast all --theme rpg --html-out .wrapped/all.html
node scripts/render-card.mjs --recap .wrapped/recap.json --cast naruto --character kakashi --svg-out .wrapped/kakashi.svg --theme rpg
```

聚合和渲染均支持下表中的系列。默认关闭，指定角色时请同时给出系列或 `all`。自定义包优先。漫威仍沿用原有规则与图腾，新增系列使用可组合的 SVG 半身头像。用 `--avatar` 可以替换主头像。

| 系列 | --cast | 角色及 --character |
| --- | --- | --- |
| 火影忍者 | `naruto` | 漩涡鸣人 `naruto`、宇智波佐助 `sasuke`、旗木卡卡西 `kakashi`、奈良鹿丸 `shikamaru`、春野樱 `sakura`、波风水门 `minato`、宇智波鼬 `itachi`、迈特凯 `guy`、大蛇丸 `orochimaru`、千手扉间 `tobirama` |
| 海贼王 | `one-piece` | 路飞 `luffy`、索隆 `zoro`、娜美 `nami`、乌索普 `usopp`、山治 `sanji`、乔巴 `chopper`、罗宾 `robin`、弗兰奇 `franky`、布鲁克 `brook`、甚平 `jinbe` |
| 龙珠 | `dragon-ball` | 孙悟空 `goku`、贝吉塔 `vegeta`、比克 `piccolo`、孙悟饭 `gohan`、布尔玛 `bulma`、克林 `krillin`、特兰克斯 `trunks`、孙悟天 `goten`、龟仙人 `roshi`、人造人18号 `android-18` |
| 名侦探柯南 | `conan` | 柯南 `conan`、灰原哀 `haibara`、毛利小五郎 `kogoro`、阿笠博士 `agasa`、赤井秀一 `akai`、安室透 `amuro`、服部平次 `heiji`、怪盗基德 `kid`、毛利兰 `ran`、目暮警官 `megure` |
| 三国演义 | `three-kingdoms` | 诸葛亮 `zhugeliang`、赵云 `zhaoyun`、曹操 `caocao`、刘备 `liubei`、关羽 `guanyu`、张飞 `zhangfei`、周瑜 `zhouyu`、司马懿 `simayi`、黄忠 `huangzhong`、孙权 `sunquan` |
| 西游记 | `journey-to-the-west` | 孙悟空 `wukong`、唐僧 `tangseng`、猪八戒 `bajie`、沙僧 `shaseng`、白龙马 `bailong`、观音 `guanyin`、哪吒 `nezha`、二郎神 `erlang`、太上老君 `laojun`、镇元子 `zhenyuan` |

新增角色各用三个指标计分。基础 44 分，按指标达到目标的比例分别最多加 28、17、9 分。缺失指标不加分，平分按角色 ID 排序。稀有度仅用于卡面装饰。数据少时匹配结果仅供娱乐。

`--cast all` 在全部 68 人中选主人格和隐藏人格，再从主指标偏向攻坚修复、评审协作的新增角色中各选一人，四人互不重复。指定主人格时其余角色仍自动匹配。

## 1. 快速启用（无需重采数据）

可以在聚合阶段生成，也可以直接对已有的 `recap.json`（含旧版不含 `character` 字段的文件）在渲染阶段开启或切换：

```bash
# 方式 A：聚合阶段直接写入漫威角色画像
node scripts/aggregate-recap.mjs \
  --input .wrapped/source-git.json \
  --cast marvel \
  --out .wrapped/recap.json

# 方式 B：对已有 recap.json 渲染漫威 RPG 英雄卡（零重采成本）
node scripts/render-card.mjs \
  --recap .wrapped/recap.json \
  --cast marvel \
  --theme rpg \
  --html-out .wrapped/card-hero.html \
  --svg-out .wrapped/card-hero.svg

# 方式 C：手动指定角色 + 内嵌本地头像（<= 512KB，支持 png/jpg/webp/svg）
node scripts/render-card.mjs \
  --recap .wrapped/recap.json \
  --cast marvel \
  --character doctor-strange \
  --avatar ./my-avatar.png \
  --theme rpg \
  --safe --strip-raw \
  --html-out .wrapped/card-hero-safe.html

# 方式 D：加载自定义 JSON 角色包（如三国 / 动漫 / 团队吉祥物）
node scripts/render-card.mjs \
  --recap .wrapped/recap.json \
  --persona-pack assets/sample-persona-pack.json \
  --theme rpg \
  --html-out .wrapped/card-custom.html
```

## 2. 内置漫威 8 英雄映射表（`--cast marvel`）

采用多维度归一化打分（避免硬编码 `if/else` 撞车），同时输出主角色与亚军角色 `runnerUp`（隐藏副人格）：

| `id` | 角色 | 工程定位 | 核心加分信号 | 矢量图腾与色板 |
| --- | --- | --- | --- | --- |
| `iron-man` | 钢铁侠（托尼·斯塔克） | 多仓架构发明家 | 高 MR 合入 + 多仓推进 + `feat` 占比 + 深夜灵感提交 | `arc-reactor`（红金） |
| `doctor-strange` | 奇异博士（史蒂芬·斯特兰奇） | 时间线排雷大师 | 高优/致命问题单 + 问题单解决数 + `fix` 占比 + 硬骨头战役 | `time-mandala`（靛紫+时间绿） |
| `captain-america` | 美国队长（史蒂夫·罗杰斯） | 团队质量守门员 | 高频 Code Review + 高活跃天数 + 搭子互动 + 稳健日行 | `star-shield`（深蓝+猩红） |
| `hulk` | 浩克（布鲁斯·班纳） | 屎山代码粉碎机 | 删改比突出（删大于增）+ `refactor`/`perf` 占比 | `smash-fist`（翠绿+暗紫） |
| `spider-man` | 蜘蛛侠（彼得·帕克） | 敏捷友好救火侠 | 小步快跑（低平均改动行）+ 高频提交 + 周五敏捷救场 | `web-mask`（红蓝） |
| `black-widow` | 黑寡妇（娜塔莎·罗曼诺夫） | 静默外科手术刀 | 周五下午 0 提交 + 精炼低改动行 + 0 回滚提交 | `crimson-hourglass`（曜石黑+绯红） |
| `thor` | 雷神（索尔·奥丁森） | 雷霆爆发战神 | 单日高爆发提交峰值 + 较长蓄力留白期 + 大块交付 | `storm-hammer`（雷电青+银） |
| `nick-fury` | 尼克·弗瑞 | 跨仓宇宙统筹者 | 横跨最多仓库 + 提交/MR/评审/问题单多线齐头并进 | `tactical-radar`（暗金+碳灰） |

## 3. `narrative.json` 角色定制字段

Agent 可在 `narrative.json` 中按需补充以下可选字段（留空则沿用自动匹配结果）：

- `characterId`：覆盖角色 ID（如 `"iron-man"`）。
- `characterQuote`：结合真实数据生成的角色专属台词。
- `characterReasons` / `safeCharacterReasons`：1–2 条匹配理由（只引用 `recap.json` 里真实存在的事实；`safeCharacterReasons` 绝不含真实仓库名与人名）。
- `characterAvatar`：本地头像路径（仅读取本机指定文件，不联网拉图）。

## 4. 自定义 JSON 角色包契约

参考 [sample-persona-pack.json](../assets/sample-persona-pack.json)，只需声明 `packId` 与 `characters[]`（含 `id`、`name`、`roleTitle`、`emblemId`、`palette`、`quote`、`rules[]`），即可通过 `--persona-pack` 无代码扩展新宇宙。

## 5. 隐私与脱敏规则

- 角色名、图腾、配色、台词不含公司敏感信息，在 `--safe --strip-raw` 模式下**完整保留**。
- `matchReasons` 会被物理替换为 `safeMatchReasons`；`--avatar` 只内嵌编码后的图像数据，绝不在输出文件中暴露本机磁盘路径。若用户外挂了个人真人照片，外发前需自行确认。
