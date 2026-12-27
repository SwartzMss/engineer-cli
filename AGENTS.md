# engineer-cli 开发指南

本指南适用于整个仓库。CLI 使用 TypeScript 和 Node.js，支持 Node.js 18.19.0 及以上。npm 包名是 `@swartzmss/engineer-cli`，安装后的命令是 `engineer-cli`。本地开发使用 `npm install` 和 `npm run check`。

架构细节见 [docs/architecture.md](docs/architecture.md)，桌面端（Tauri + React + Rust）业务边界与开发规范见 [desktop/AGENTS.md](desktop/AGENTS.md)，Skill 组织方式见 [skills/README.md](skills/README.md)，用户用法见 [README.md](README.md)。

## 新增或修改子命令

1. **先定义命令的调用方式。** 明确用户要完成的任务、完整命令路径、必填参数、默认值和取值范围、所需配置或权限、预期结果和副作用。已有命令的参数、JSON 字段和退出码可能被脚本或 Skill 使用，改变这些约定时在 PR 和变更记录中说明影响。
2. **在现有命令域注册。** 在 [`src/cli/commands/domains/`](src/cli/commands/domains/) 下选择对应文件，补齐 Commander 参数定义和 `--help`。命令层负责参数和路由，执行时再按需导入 [`src/cli/handlers/`](src/cli/handlers/) 下的 Handler。只有新增顶层命令域时，才在 [`register.ts`](src/cli/commands/register.ts) 添加根帮助与懒加载入口。
3. **声明访问类型。** 每个可执行命令用 `setCommandMetadata` 声明完整命令名和 `access`。只读命令用 `read`，普通本地副作用按现有约定用 `local`，需要确认的写操作用 `write`。写操作通过 `attachWriteCommandAction` 提供 `preview` 和 `commit`，默认预览，`--yes` 确认执行，`--dry-run` 优先。`skills install` 和 `system update` 都声明为 `write`。
4. **复用现有执行和输出层。** Handler 返回结构化数据，本机环境和 npm 更新逻辑放在 [`src/runtime/`](src/runtime/)。沿用统一 Presenter 和 `CliError`，保证 `--json` 的结果是 stdout 上的一行 JSON，进度在 stderr，错误包含稳定错误码和适用的修复提示。全局参数放在第一个命令域之前，例如 `engineer-cli --json system status`。
5. **同步用户和 Agent 的用法。** 在 README 相关小节更新公开命令的用途和示例。新增命令时，按以下规则检查 Skill 入口和详细说明。
   - 新增命令域、通用能力，或改变命令的发现和调用方式时，更新 [`skills/engineer-cli/SKILL.md`](skills/engineer-cli/SKILL.md)。用一句话说明适用场景和对应的 `--help`。
6. **从真实 CLI 入口验证。** 检查命令帮助、一次正常调用、相关的无效输入或失败分支，以及退出码和 JSON 输出。写操作还应验证预览、确认和 `--dry-run`。按需要在 [`test/`](test/) 补回归测试，更新测试使用隔离的 npm 前缀和本地模拟 Registry。运行 `npm run check`，并在 PR 中交代命令示例、兼容性影响和验证结果。

## 维护 CHANGELOG.md

- [CHANGELOG.md](CHANGELOG.md) 是用户可见版本历史的维护位置。开发中把新增命令、默认值或输出变化、用户可见的缺陷修复先记入顶部的 `## 未发布` 小节。说明使用者会看到什么变化，以及是否要调整配置或脚本。
- 准备发版时，将本次发布的条目归入对应版本小节，例如 `## 0.2.0`，并使标题与 `package.json` 的 `version` 一致。仍待后续发布的条目留在 `## 未发布`，已发布版本按从新到旧排列。
- `system update` 显示当前版本、npm `latest` 和 GitHub `main` 上的变更记录链接。发布前确认对应版本小节已进入 `main`。

## 发布 npm 包

1. 在发布改动里更新 `package.json` 的 `version` 和 `CHANGELOG.md` 对应版本小节，说明有影响的命令、配置或 JSON 输出变化。
2. 在准备发布的源码上运行 `npm run check` 和 `npm pack --dry-run`。确认打包清单包含 `dist/cli.js`、`CHANGELOG.md` 和 `skills/engineer-cli/SKILL.md`。
3. 从已合入 `main` 的发布提交构建。实际发布需获得授权并使用有 `@swartzmss` 发布权限的 npm 账号。仓库的 CI 执行验证，发布命令由获授权的维护者运行。

   ```sh
   npm publish --access public --registry https://registry.npmjs.org/
   ```

4. 发布后查询 npm 上的 `latest`，核对它与本次发布版本一致，并用已安装的 CLI 验证 `engineer-cli --json system update` 返回的版本和变更记录链接。

   ```sh
   npm view @swartzmss/engineer-cli@latest version --registry https://registry.npmjs.org/
   ```
