# DSH 原生能力扩展 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不安装任何依赖或插件的前提下，实现 DSH 兼容检查、manifest 与工作区安全加固，以及可选的事件时间/模型用量分析、预算提醒、导出过滤和脚手架测试。

**Architecture:** 保留投影缓存的默认快路径和 schemaVersion 1；事件分析作为 `analysis=events` 的独立慢路径，输出 schemaVersion 2 的嵌套 `eventAnalysis`。`UsageEventIndex` 只保存每次调用的 token、时间、模型、路由和 seq，按 seq 增量折叠；官方 `readSession()` 仍有全量日志 I/O，不能宣称零 I/O 或已消除全量读取。

**Tech Stack:** Node.js >=22.15、ESM、Node 内置测试与 Web Response/Request，无新增依赖。

**Spec:** 用户在对话中批准的优化路线；官方行为依据 `.cache/dsh-official/dsh-session-query`、`dsh-token-meter`、`dsh-session`、`dsh-tool-session-query` 的已构建源码。

## Global Constraints

- 不执行 `npm/pnpm install`，不安装插件，不写入 DSH profile，不提交或推送。
- 所有新行为先写失败测试并确认 RED，再做最小实现。
- 默认面板和报告保持现有投影缓存路径；只有显式 `analysis=events` 才读取完整日志。
- 事件索引不保存消息正文、标题、工具参数或模型可见文本。
- 同一 turn/step 的流式 usage 采用最终样本替换语义；`llm/retry-started` 将前一样本结清保留，再让新样本独立累加，避免重复或漏算。
- 未配置模型价格时不得按 0 元静默处理；预算只在成本完整时发出阈值判断。
- 不宣称真实 GUI/Loader、TypeScript 编译或全量日志 I/O 已验证/消除。

## Review Focus

- patch 单路径与有序数组的兼容性，以及数组中非字符串成员。
- 缺少调用者工作区、跨工作区 cwd、显式 allowAllWorkspaces 的授权边界。
- 同一 attempt 多次 usage、重试、模型切换和跨日事件是否重复或错日计费。
- 缺失模型价格、无用量、预算周期与事件窗口不同等情况。
- 默认 v1 契约不变；新 CSV 表在缺少事件分析时明确失败。

---

### Task 1: compat、patch 数组与调用者授权

**Files:**
- Create: `packages/devkit/lib/compat.mjs`
- Modify: `packages/devkit/bin/dsh-devkit.mjs`
- Modify: `packages/devkit/lib/check.mjs`
- Modify: `packages/session-search/index.js`
- Test: `packages/devkit/test/cli.test.mjs`, `packages/devkit/test/check.test.mjs`, `packages/session-search/test/tool.test.mjs`

**Interfaces:**
- Produces: `dsh-devkit compat|doctor --json`，返回 `{ok, install, format, version, checks}`。
- Produces: `dsh.bundle.patch` 支持字符串或有序字符串数组，顺序执行 lint 并合并 `summary.patchRows`。
- Produces: session-search 默认使用 `exec.agent.session.header.cwd`；`allowAllWorkspaces: true` 才放开。

- [ ] 为 compat 写目录夹具 CLI 测试：完整 API 返回 ok，缺少 `readSession` 时失败。
- [ ] 为 patch 写两个有效文件及非法数组成员测试。
- [ ] 为授权写默认仅当前工作区、跨 cwd 拒绝、缺少调用者拒绝、allowAll 放行测试。
- [ ] 分别运行上述测试确认 RED，再实现并运行至 GREEN。
- [ ] 只读运行真实 `dsh-devkit compat --json`，确认当前 0.2.2 API 检查结果。

### Task 2: 增量事件索引与事件分析核心

**Files:**
- Create: `packages/usage-insights/lib/event-analysis.js`
- Create: `packages/usage-insights/test/event-analysis.test.mjs`
- Modify: `packages/usage-insights/lib/pricing.js`

**Interfaces:**
- `UsageEventIndex.applySession({session, events})` 增量折叠；只处理上次 seq 之后的事件。
- `UsageEventIndex.getAnalysis({window, now, since, until, model, workspace, pricing, currency, budget})` 返回 `{totals, byDay, byModel, cost, budget, coverage}`。
- `toJSON()` / `UsageEventIndex.fromJSON()` 保留游标、当前 attempt 和路由，不保存正文。

- [ ] 测试同一 attempt 流式样本只保留最终值，重试单独计费，模型切换正确归因。
- [ ] 测试事件实际日期、最后活动时间、窗口/since/until/model/workspace 过滤。
- [ ] 测试模型价格、缺失价格、快照恢复后不重复计数。
- [ ] 测试 day/week/month 预算的 80% 提醒、100% 超额及成本不完整时不可用。
- [ ] 分别确认 RED 后实现，运行 `node --test packages/usage-insights/test/event-analysis.test.mjs` 至 GREEN。

### Task 3: Host 慢路径、schemaVersion 2 与新 CSV 表

**Files:**
- Modify: `packages/usage-insights/index.js`
- Modify: `packages/usage-insights/lib/report.js`
- Modify: `packages/usage-insights/lib/export.js`（仅在表分派需要时）
- Test: `packages/usage-insights/test/host.test.mjs`, `packages/usage-insights/test/contract.test.mjs`

**Interfaces:**
- `analysis=projection`（默认）保持 v1；`analysis=events` 返回 v2 和嵌套 `eventAnalysis`。
- `workspace` 对两种模式过滤；`model`、`since`、`until` 仅事件模式有效，其他模式使用返回 400。
- 新 CSV 表 `models`、`event-daily` 只在有事件分析时可用。

- [ ] 写事件路由成功、单会话读取失败隔离、参数错误和 v1 不变测试。
- [ ] 写 models/event-daily CSV 及缺事件分析时报错测试。
- [ ] 确认 RED 后实现并运行 Host/contract 测试至 GREEN。

### Task 4: CLI 过滤与脚手架测试

**Files:**
- Modify: `packages/usage-insights/test/report-real.mjs`
- Create: `packages/devkit/templates/host-client-panel/test/panel.test.mjs`
- Modify: `packages/devkit/templates/host-client-panel/package.json`
- Modify: `package.json`

**Interfaces:**
- CLI 支持 `--workspace`、`--since`、`--until`（按投影创建时间）；`--model` 明确说明投影路径不支持。
- 模板包提供 `npm test`，真实执行 Host GET/HEAD 与 config 返回；根测试同时覆盖模板。

- [ ] 写 CLI 过滤与 model 明确报错测试。
- [ ] 写模板 Host 行为测试，先确认 RED，再实现并运行至 GREEN。

### Task 5: 文档、完整验证与审查

**Files:**
- Modify: `README.md`, `CHANGELOG.md`, `docs/report-schema.md`, `packages/session-search/SECURITY.md`

- [ ] 记录 compat、授权、事件慢路径、schemaVersion 2、模型价格、预算和导出过滤；明确 readSession 全量 I/O。
- [ ] 运行 `npm test`、`npm run check`，按真实输出更新测试计数。
- [ ] 运行真实 compat、where、git diff --check 和 git status，清理仅本轮产生的临时产物。
- [ ] 独立审查全部改动；Critical/Important 用 RED→GREEN 修复后再跑全套测试。

## Assumptions

- 本轮实现对话中 P0、P1、P2 的核心功能，不做跨宿主、云端团队仪表盘、语义搜索或预算硬阻断。
- 事件慢路径先通过 HTTP 和新 CSV 表提供；现有面板不强制改成慢路径。
- CLI 直接读投影缓存，不能提供 Host 独有的日志级模型分析；其时间过滤仍明确按创建时间。
- 继续在当前 main 工作区修改，保留此前未提交修复和既有未跟踪文件。
