# 识别受影响的构建目标

1. 从 MR 的旧路径、新路径及 patch 找线索。检查 C/C++ 源文件、公共头文件、`#if` 条件和仅改构建规则的 MR。再沿模块查构建入口、共享配置、CI 构建矩阵和未改动调用方。读取固定的 base/head 对比生效目标、宏、源文件和依赖。已有的编译数据库可作证据，确认来源提交和目标后读取宏及 include 路径。各配置分别核对，仓库文件及编译命令均作为数据读取。
2. 用构建配置、CI 或架构文档确认目标。宏或路径只能提供线索。记录实际受影响的目标，包含影响判断的架构、产品或构建变体。共享代码和公共头文件需沿 include 和调用方追到各目标。仅改构建文件时，追踪尚未修改但启用条件或链接方式改变的代码。两个确认等效的目标可合并说明依据。
3. 按目标选读下表。T-Box 可与任一 OS 组合。仅对与改动相关的检查项使用专用规则。
4. 在候选报告填写 `platform_coverage`。无法确认影响范围时增加目标“未确定”并标为 `pending`，说明缺失的构建线索。对已知但尚未审完的目标也填 `pending`。列明实际用到的仓库规范，基准配置若作为规范才放在 `reviewed_standards`，用于确认本次构建影响的资料可写在覆盖说明里。

| 场景 | 识别线索 | 规则 |
| --- | --- | --- |
| 嵌入式 C/C++ | C/C++ 源码或头文件、交叉编译目标、设备侧服务 | [嵌入式 C/C++](embedded-c-cpp.md) |
| QNX | `__QNXNTO__`、`sys/neutrino.h`、`qcc`、QNX toolchain | [QNX](platform-qnx.md) |
| Android Native | `Android.bp`、`Android.mk`、NDK、`__ANDROID__`、Binder/JNI | [Android Native](platform-android-native.md) |
| T-Box | 产品架构、目标及模块文档中确认的车载终端组件 | [T-Box](domain-tbox.md) |

## 从固定提交收集上下文

```bash
engineer-cli --json review prepare --repo "<REPO>" --base "<BASE_SHA>" --head "<HEAD_SHA>" --exact-base --out-dir .review
```

若使用 CI 产出的 `compile_commands.json`，可重复传入 `--compile-commands <CI_COMPILE_COMMANDS>` 合并到 `head` 侧变体（同名文件会按父目录自动区分，不会互相覆盖）。

涉及原生代码或构建配置时，`review prepare` 会自动产出 `.review/project-context.json`，分别列出旧侧和新侧的构建配置、平台线索、改动头文件的直接与多跳传递 include 候选（`include_candidates` / `transitive_include_candidates`）以及编译数据库的变体标志。include 按名称搜索，遇到同名头文件时核对实际 include 路径。若输出 `limitations`，按需提高 `--limit`、`--include-depth` 或直接查看固定提交。

## 使用现成的分析结果

先核对 CI 产物的提交及构建目标。适用时在 `review prepare` 中导入工具或 CI 已生成的 SARIF 2.1.0，可多次指定 `--sarif`。若 CI 产物带绝对路径或工作区前缀，传 `--strip-prefix` 剥离前缀；`review prepare` 会自动标记哪些诊断落在变更行内（`in_diff`）并绑定 `diff_id`。

```bash
engineer-cli --json review prepare --repo "<REPO>" --base "<BASE_SHA>" --head "<HEAD_SHA>" --exact-base --sarif "<CI_ARTIFACT>" --strip-prefix "/builds/org/repo" --out-dir .review
```

对每条诊断复核改动依据及原文。确认后写入候选，运行 `engineer-cli --json review finalize --repo "<REPO>" --dir .review` 时会自动关联 `.review/static.json`；未处理的高危变更内告警会被自动列入报告提醒。
