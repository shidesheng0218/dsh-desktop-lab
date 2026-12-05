# Devkit 输出路径安全 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 防止 devkit 在抽取官方文件或强制生成脚手架时跟随预存在的输出符号链接，清理或写入输出根之外的文件。

**Architecture:** 新增一个内部输出路径模块，统一根目录规范化、词法边界和逐段 `lstat` 检查。`docs` / `source` 先把所有包的清理与写入计划及路径预检完成，再执行变更；`scaffold --force` 先按模板清单预检所有目标，再复制。

**Tech Stack:** Node.js >=22.15、ESM、`node:fs`、`node:path`、Node 内置测试，无新增依赖。

**Spec:** `docs/superpowers/specs/2026-12-05-dsh-personal-user-p0-design.md`

## Global Constraints

- 不安装 DSH 插件、不写 DSH profile、不运行依赖安装、不读取个人 `~/.dsh`。
- 所有测试只使用 `fs.mkdtempSync()` 创建的临时目录；外部哨兵也位于该临时根内。
- 输出根之前的正常祖先链接允许通过 `realpath` 规范化；输出根自身及其内部任何目标组件不得为符号链接。
- `lstat` 必须覆盖失效符号链接；不得只依赖会跟随链接的 `existsSync()`。
- 危险路径必须在任何既有文件清理或目标文件写入之前失败；不存在输出根的必要创建除外。
- 不承诺解决检查与写入之间并发替换目录的 TOCTOU 攻击。
- 不改变正常空目录生成、普通缓存刷新和合法 `--force` 覆盖行为。
- 不修改 usage-insights、session-search 或 SDK，不处理 compat、optionalDependencies、安装指引和 CLI 缺包退出码。
- 不自动提交或推送；每个任务只做审查检查点。

## Review Focus

- 失效符号链接：`existsSync()` 可能返回 false，Task 1 用根目录和嵌套目录的 broken symlink 测试固定必须拒绝。
- 第二个目标包存在危险路径：Task 2 断言第一个正常包也不会被部分清理或更新。
- 输出根之前的祖先链接：Task 1 断言其可被规范化，避免把 macOS 常见链接路径误判为输出内部链接。
- `scaffold --force` 的中间目录链接：Task 3 同时断言外部哨兵和目标内既有文件均不被覆盖。
- 合法普通路径：每个任务保留既有成功用例，防止安全修复退化为拒绝所有写入。

---

### Task 1: 共享输出路径守卫

**Files:**
- Create: `packages/devkit/lib/output-paths.mjs`
- Create: `packages/devkit/test/output-paths.test.mjs`

**Interfaces:**
- Produces: `prepareOutputRoot(root: string): string`。解析绝对路径，拒绝文件或符号链接根，逐段创建缺失根目录，返回 `fs.realpathSync()` 后的目录路径。
- Produces: `assertSafeOutputPath(root: string, relative?: string): string`。默认 `relative=''`；检查固定根和目标的词法边界及所有已存在组件，返回绝对目标路径。
- Consumes: 仅 Node `fs/path`；Task 2/3 使用上述两个函数。

- [ ] **Step 1: 写共享守卫失败测试**

在 `output-paths.test.mjs` 导入上述两个函数，使用临时目录覆盖：

- `prepareOutputRoot()` 能创建普通缺失目录并返回 realpath；普通文件作为根时抛错。
- 根目录为有效或失效符号链接时均抛错。
- 根路径之前的祖先为目录链接时允许，返回值等于规范化后的实际目录。
- `assertSafeOutputPath(root, '../outside')` 与绝对路径逃逸均抛错。
- 根目录自身、有效嵌套目录链接、失效嵌套目录链接和最终文件链接均抛错。
- 普通嵌套相对路径返回 `path.join(root, relative)`，且不要求最终文件已经存在。
- 每个错误断言使用 `assert.throws()`，并检查消息包含实际危险路径，不读取链接目标内容。

- [ ] **Step 2: 运行测试确认 RED**

Run: `node --test packages/devkit/test/output-paths.test.mjs`
Expected: FAIL，首先表现为 `../lib/output-paths.mjs` 不存在。

- [ ] **Step 3: 实现最小路径守卫**

在 `output-paths.mjs` 实现两个导出函数。用 `lstatSync()` 配合仅捕获 `ENOENT` 的辅助函数识别存在性；通过 `path.relative()` 校验目标仍在根内。创建缺失根目录时逐段检查，不用一次递归 mkdir 跳过中间链接检查。

`assertSafeOutputPath()` 每次都从固定根开始逐段检查，返回解析后的目标；根不存在或不是目录时抛错。不要添加网络、子进程或写文件辅助函数。

- [ ] **Step 4: 运行测试确认 GREEN**

Run: `node --test packages/devkit/test/output-paths.test.mjs`
Expected: 全部通过，包括 broken symlink 与祖先链接用例。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && git diff -- packages/devkit/lib/output-paths.mjs packages/devkit/test/output-paths.test.mjs`
Expected: 无 whitespace 错误；diff 仅包含共享守卫及测试。

### Task 2: docs / source 全量预检后变更

**Files:**
- Modify: `packages/devkit/lib/extract.mjs`
- Modify: `packages/devkit/test/extract.test.mjs`
- Consumes: `packages/devkit/lib/output-paths.mjs`

**Interfaces:**
- Consumes: `prepareOutputRoot()` 与 `assertSafeOutputPath()`。
- Produces: 既有 `extractDocs({app,out,force?,filter?})`、`extractSource({app,out,packages,force?})` 签名和返回形状不变。
- Internal: 将 `reconcileDocs()` / `reconcileSource()` 的“收集过期文件”和“删除”分开；所有包的计划完成前不执行删除或写入。

- [ ] **Step 1: 写抽取越界与部分写入失败测试**

在 `extract.test.mjs` 增加：

- `docs 拒绝包目录链接且不清理链接另一侧文件`：源包含有效 README；`out/alpha -> outside/alpha`，外部含旧 README 和哨兵。断言 `extractDocs()` 抛错、外部全部内容不变、`out/INDEX.txt` 不存在。
- `source 拒绝 lib 目录链接且不产生部分更新`：请求 `['alpha','beta']`；alpha 是正常旧输出且待刷新，beta 的 `lib` 指向外部含旧 JS 和哨兵的目录。断言抛错、beta 外部不变、alpha 旧输出也没有被提前更新或删除。
- 根目录链接和失效链接至少各一个集成用例，证明公开 `extractDocs()` / `extractSource()` 入口不会绕过 Task 1 守卫。
- 既有“变化内容刷新与过期清理”测试继续作为正常路径对照。

- [ ] **Step 2: 运行测试确认 RED**

Run: `node --test packages/devkit/test/output-paths.test.mjs packages/devkit/test/extract.test.mjs`
Expected: 新增集成测试 FAIL；旧实现可能跟随链接修改外部文件，测试结束后仍由临时根统一清理。

- [ ] **Step 3: 实现两阶段抽取**

在 `extractDocs()` / `extractSource()` 开头固定规范化输出根。第一阶段为所有目标包收集：wanted 文件、目标路径、过期清理文件及 `INDEX.txt`；使用 `assertSafeOutputPath()` 预检根、包目录、待写文件和清理文件。收集过期文件时不得删除。

第二阶段才按既定顺序删除过期文件并写入。`writeFile()` 创建父目录和写入前再次调用路径守卫；保持 `force`、文件计数、`missing`、搜索索引及保留非生成文件的现有语义。

- [ ] **Step 4: 运行抽取测试确认 GREEN**

Run: `node --test packages/devkit/test/output-paths.test.mjs packages/devkit/test/extract.test.mjs`
Expected: 全部通过，危险路径无外部修改、无第一个包的部分更新，正常刷新不回归。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && git diff -- packages/devkit/lib/output-paths.mjs packages/devkit/lib/extract.mjs packages/devkit/test/output-paths.test.mjs packages/devkit/test/extract.test.mjs`
Expected: diff 不包含 ASAR reader、CLI 或无关抽取语义变化。

### Task 3: scaffold --force 全量目标预检

**Files:**
- Modify: `packages/devkit/lib/scaffold.mjs`
- Create: `packages/devkit/test/scaffold.test.mjs`
- Consumes: `packages/devkit/lib/output-paths.mjs`

**Interfaces:**
- Consumes: Task 1 的两个路径函数。
- Produces: 既有 `scaffold(options)` 参数、返回 `{target,written,panelId,rowId}` 和模板变量行为不变。
- Test: 新的 scaffold 专项测试独立于校验器测试；`check.test.mjs` 只在必要时调整共享临时目录清理，不复制安全用例。

- [ ] **Step 1: 写 scaffold 失败测试**

在 `scaffold.test.mjs` 覆盖：

- `目标根为符号链接时拒绝`：根链接指向 outside，断言抛错且 outside 为空。
- `--force 拒绝中间目录链接且不覆盖任何文件`：合法目标内预置 `package.json` 哨兵，`locale -> outside/locale`，外部 `en.json` 为哨兵；执行后两个哨兵均保持原文，目标未生成其他文件。
- `--force 拒绝最终文件链接`：`client.js -> outside/client.js`，断言外部内容与目标既有内容不变。
- `普通空目录生成与合法 --force 覆盖成功`：验证既有 `written` 列表、关键 manifest 字段和普通文件更新。

- [ ] **Step 2: 运行测试确认 RED**

Run: `node --test packages/devkit/test/scaffold.test.mjs`
Expected: 中间目录链接用例 FAIL，外部哨兵被旧实现覆盖或目标已出现部分文件。

- [ ] **Step 3: 实现复制前预检**

保留现有名称校验、非空目录无 `--force` 拒绝和模板源链接检查。先枚举模板相对文件清单，对目标根、每个目标父目录和最终文件调用 `assertSafeOutputPath()`；全部通过后再执行现有替换和复制。

写入每个文件前再次调用路径守卫。返回的 `target` 保持为 `path.resolve(options.dir)` 的既有形态，不改成 realpath。

- [ ] **Step 4: 运行 scaffold 与既有校验测试确认 GREEN**

Run: `node --test packages/devkit/test/output-paths.test.mjs packages/devkit/test/scaffold.test.mjs packages/devkit/test/check.test.mjs`
Expected: 全部通过，合法模板仍达到零错误零警告。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && git diff -- packages/devkit/lib/output-paths.mjs packages/devkit/lib/scaffold.mjs packages/devkit/test/output-paths.test.mjs packages/devkit/test/scaffold.test.mjs packages/devkit/test/check.test.mjs`
Expected: diff 仅包含 scaffold 路径安全与必要测试。

### Task 4: 文档与全量默认验证

**Files:**
- Modify: `CHANGELOG.md`
- Test: 全部默认测试和插件静态检查

**Interfaces:**
- Consumes: Task 1–3 的实际实现与测试输出。
- Produces: 与实际行为一致的 Unreleased 修复记录和可复核验证结果；不产生 GUI 验收结论。

- [ ] **Step 1: 更新变更记录**

在现有 `CHANGELOG.md` 的顶部 `Unreleased → Fixed` 增加一条：docs/source/scaffold 在清理或覆盖前拒绝输出根及内部符号链接，避免条件性包外写删。不要新建第二个 Unreleased，不写未执行的真实 Desktop 结果。

- [ ] **Step 2: 运行完整默认验证**

Run: `npm test`
Expected: 全部默认测试通过；仅既有两个真实缓存测试按默认条件跳过。若面板工作流尚未完成，停止本任务并先完成面板工作流，不得将本任务标记为全量验证通过。

Run: `npm run check && git diff --check`
Expected: 两个插件均 0 错误、0 警告，无 whitespace 错误。

- [ ] **Step 3: 审查最终 diff 与边界**

Run: `git status --short && git diff -- packages/devkit CHANGELOG.md`
Expected: 仅包含计划允许的 devkit、测试和变更记录；没有缓存、真实会话、下载文件、依赖目录或 DSH profile。

- [ ] **Step 4: 记录验证边界**

在最终汇报中列出实际命令、通过/失败数量和未执行项。明确未安装插件、未写 profile、未运行 `test:real`、未做真实 Desktop GUI 验收；Node 22.15 的验证交由 CI，本机结果不冒充矩阵结果。
