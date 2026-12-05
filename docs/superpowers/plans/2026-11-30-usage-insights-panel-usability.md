# Usage Insights 面板可用性闭环 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为 usage-insights 面板增加工作区筛选、当前筛选 CSV 导出和窗口内缺缓存警告，并以真实 Desktop 验收确认完整链路。

**Architecture:** Host 在一次 `listSessions()` 中派生未过滤 workspace facets 和过滤后的投影报告；Client 用三态 workspace 选择继承或覆盖 config，并复用现有请求取消机制。CSV 继续由 Host 生成，coverage 只增加可选字段，默认投影路径不读取完整日志。

**Tech Stack:** Node.js >=22.15、ESM、React `createElement`、Node 内置测试、Web Request/Response、URLSearchParams，无新增依赖。

**Spec:** `docs/superpowers/specs/2026-11-30-usage-insights-panel-usability-design.md`

## Global Constraints

- 默认投影只使用 `sessionProjectionCache.cachedSnapshot()`；不得新增 `readSession()` 或完整日志 I/O。
- 保持 ESM、无 Client 构建步骤、React `createElement` 和零新增运行时依赖。
- `report.schemaVersion` 保持 1；新字段只能可选新增，既有字段名称和语义不变。
- 所有新增可见文案同时提供 zh/en；英文渲染不得出现中日韩字符，样式不得引入字面颜色。
- 不实现 events UI、价格配置、JSON 下载、Top sessions 跳转、通知、归因、session-search、SDK 或 devkit 改动。
- 默认测试不得读取个人 `~/.dsh`；不得自动安装插件或修改 DSH profile。
- 不修改既有 `.progress.md`、`NEXT_STEPS.md`；不提交或推送，除非用户另行明确要求。
- 每个任务结束只做审查检查点；Git commit 不是默认执行步骤。

## Review Focus

- `config.workspace` 存在时，继承默认与显式“全部工作区”必须可区分；Task 2/3/4 用 `workspace=` 和导出参数测试固定。
- 重复 basename、Unicode、空格和特殊字符 cwd 不得产生歧义或错误 URL；Task 2/3 覆盖 facets 和选项。
- 窗口边界、窗口外缺缓存和投影读取异常不得夸大当前警告；Task 1/2 覆盖统一时间边界与计数子集。
- 快速切换筛选、刷新和加载中的旧导出链接不得展示过期数据；Task 3/4 覆盖 abort、serial 和 ready 状态。
- `sessions` 导出不得退化为 Top N，导出也不得冒充上一屏字节快照；Task 2/4/6 分别验证 Host、URL 和真实下载。

## File Structure

- `packages/usage-insights/lib/core.js`：拥有唯一创建时间窗口判断。
- `packages/usage-insights/lib/report.js`：拥有报告 coverage 契约，不感知 HTTP facets。
- `packages/usage-insights/index.js`：拥有列表读取、facets、workspace 解析、投影采集和 HTTP 响应。
- `packages/usage-insights/client.js`：拥有筛选状态、查询构造、导出控件、警告和双语展示；不聚合或序列化 CSV。
- `packages/usage-insights/test/{core,contract,host,client}.test.mjs`：分别冻结纯逻辑、报告契约、Host 集成和 Client 交互。
- `docs/report-schema.md`、`README.md`、`CHANGELOG.md`：记录实际交付的契约和验证边界。
- `docs/verification/2026-11-30-usage-insights-panel-smoke.md`：仅记录实际执行的 Desktop 验收，不预写通过结论。

---

### Task 1: 共享时间窗判断与 coverage 契约

**Files:**
- Modify: `packages/usage-insights/lib/core.js:125-141`
- Modify: `packages/usage-insights/lib/report.js:196-239`
- Test: `packages/usage-insights/test/core.test.mjs`
- Test: `packages/usage-insights/test/contract.test.mjs:66-73`

**Interfaces:**
- Produces: `isCreatedAtInWindow(createdAt: unknown, window?: {kind?: string, now?: number}): boolean`。
- Produces: `buildReport()` 新可选参数 `withoutCacheRecordInWindow?: number`；提供整数时在 `report.coverage` 增加同名字段。
- Consumes: 既有 `WINDOWS`、`numberOr()`、`filterByWindow()` 和 `buildReport({now})`。

- [ ] **Step 1: 写共享时间边界和 coverage 失败测试**

在 `core.test.mjs` 导入 `isCreatedAtInWindow`，用固定时钟覆盖边界：

```js
const now = 200_000_000;
const since = now - 24 * 60 * 60 * 1000;
assert.equal(isCreatedAtInWindow(since, { kind: '24h', now }), true);
assert.equal(isCreatedAtInWindow(since - 1, { kind: '24h', now }), false);
assert.equal(isCreatedAtInWindow(0, { kind: 'all', now }), true);
assert.equal(isCreatedAtInWindow(0, { kind: 'unknown', now }), true);
assert.deepEqual(
  filterByWindow([{ createdAt: since }, { createdAt: since - 1 }], { kind: '24h', now }),
  [{ createdAt: since }],
);
```

在 `contract.test.mjs` 的 `report()` helper 透传 `withoutCacheRecordInWindow`，新增断言：

```js
const r = report({ withoutCacheRecord: 1, withoutCacheRecordInWindow: 1 });
assert.equal(r.schemaVersion, 1);
assert.equal(r.coverage.withoutCacheRecord, 1);
assert.equal(r.coverage.withoutCacheRecordInWindow, 1);
assert.ok(!('withoutCacheRecordInWindow' in report().coverage));
```

- [ ] **Step 2: 运行测试确认 RED**

Run: `node --test packages/usage-insights/test/core.test.mjs packages/usage-insights/test/contract.test.mjs`
Expected: FAIL；首先表现为 `isCreatedAtInWindow` 没有导出，coverage 新断言在导出修复后仍应失败。

- [ ] **Step 3: 实现最小纯逻辑**

在 `core.js` 导出 `isCreatedAtInWindow()`，复用 `WINDOWS` 和 `numberOr()`：未知窗口返回 `true`，有限窗口使用 `numberOr(createdAt) >= now - span`。让 `filterByWindow()` 只负责按该 helper 过滤，不保留第二套边界算法。

在 `report.js` 的 options JSDoc 和 coverage 装配中增加可选 `withoutCacheRecordInWindow`，仅 `Number.isInteger()` 时输出；不改既有字段顺序以外的任何语义。

- [ ] **Step 4: 运行测试确认 GREEN**

Run: `node --test packages/usage-insights/test/core.test.mjs packages/usage-insights/test/contract.test.mjs`
Expected: PASS，且 `SCHEMA_VERSION` 仍为 1。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && git diff -- packages/usage-insights/lib/core.js packages/usage-insights/lib/report.js packages/usage-insights/test/core.test.mjs packages/usage-insights/test/contract.test.mjs`
Expected: 无 whitespace 错误；diff 仅包含本任务接口和测试。

### Task 2: Host facets、实际 workspace 与窗口内 coverage

**Files:**
- Modify: `packages/usage-insights/index.js:43-121`
- Modify: `packages/usage-insights/index.js:151-247`
- Test: `packages/usage-insights/test/host.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 `isCreatedAtInWindow()` 和 `buildReport({now, withoutCacheRecordInWindow})`。
- Produces: `WorkspaceFacet = {cwd: string, label: string}`。
- Produces: 内部 `collectReport()` 返回 `{report, facets: {workspaces: WorkspaceFacet[]}}`。
- Produces: JSON 外层新增 `workspace: string | null`、`facets: {workspaces: WorkspaceFacet[]}`；CSV 响应不变。

- [ ] **Step 1: 写 Host 失败测试**

新增“facets 来自未过滤全集且只读取一次会话列表”：构造 alpha、beta 和重复 cwd，包装 `listSessions` 计数，请求指定 alpha 后断言：

```js
assert.equal(listCalls, 1);
assert.equal(body.workspace, '/Users/example/project-alpha');
assert.deepEqual(body.facets.workspaces, [
  { cwd: '/Users/example/project-alpha', label: 'project-alpha' },
  { cwd: '/Users/example/project-beta', label: 'project-beta' },
]);
assert.equal(body.report.coverage.listed, 1);
```

另加：重复 cwd 去重、空/非字符串 cwd 排除、`?workspace=` 返回 `workspace === null` 且不过滤、无匹配 workspace 返回空报告但 facets 完整。

新增“coverage 区分候选全集和窗口内”：一个窗口内有缓存、一个窗口内缺缓存、一个窗口外缺缓存，断言：

```js
assert.deepEqual(body.report.coverage, {
  listed: 3,
  inWindow: 2,
  withoutCacheRecord: 2,
  withoutCacheRecordInWindow: 1,
});
```

包装 `readSession` 计数，断言默认 projection 请求和 CSV facets 采集均为 0 次。在既有“单个会话的投影读取抛异常”用例中补充 `withoutCacheRecordInWindow === 2`，证明异常被计入当前窗口而不是被吞掉。

- [ ] **Step 2: 运行 Host 测试确认 RED**

Run: `node --test packages/usage-insights/test/host.test.mjs`
Expected: FAIL；`body.facets`、`body.workspace` 和 `withoutCacheRecordInWindow` 尚不存在。

- [ ] **Step 3: 实现 Host 数据流**

在 `index.js` 定义内部 `normalizeWorkspace(value)`：仅非空字符串返回原值，其他返回 `undefined`。定义 facet label 时复用当前 basename 语义。

`collectReport()` 先保留 `allRecords`，按 `cwd` 去重并以字典序生成 facets，再过滤 records。固定一次 `now = Date.now()`；缺 snapshot 时同时累计现有 `missingCache` 和满足 `isCreatedAtInWindow(header.createdAt, {kind: windowKind, now})` 的 `missingCacheInWindow`。把同一个 `now` 和两个计数传给 `buildReport()`。

路由解析出实际 workspace 后同时用于采集和 JSON 外层；`null` 仅用于 JSON 表示“全部”。CSV 从 `{report}` 继续原有 `toCsv()`，JSON 从 `{report, facets}` 组装，不发起第二次 `listSessions()`。

- [ ] **Step 4: 运行 Host 与契约测试确认 GREEN**

Run: `node --test packages/usage-insights/test/host.test.mjs packages/usage-insights/test/core.test.mjs packages/usage-insights/test/contract.test.mjs`
Expected: PASS；默认 projection 的 `readSession` 调用数为 0。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && node packages/devkit/bin/dsh-devkit.mjs check packages/usage-insights`
Expected: 无 whitespace 错误，静态检查 0 错误、0 警告。

### Task 3: Client 工作区筛选与请求代际

**Files:**
- Modify: `packages/usage-insights/client.js:34-154`
- Modify: `packages/usage-insights/client.js:502-550`
- Modify: `packages/usage-insights/client.js:613-649`
- Test: `packages/usage-insights/test/client.test.mjs:293-355`
- Test: `packages/usage-insights/test/client.test.mjs:725-866`

**Interfaces:**
- Consumes: Task 2 的 `{window, workspace, facets, report}` JSON 外层。
- Produces: 内部 `buildQuery({window?, workspace?, format?, table?}): string`，由 Task 4 复用；返回空串或以 `?` 开头。
- Produces: Panel workspace 三态：`undefined` 继承 config、`null` 显式全部、非空字符串精确筛选。

- [ ] **Step 1: 写筛选与特殊路径失败测试**

更新 `readyFetch()` 让响应包含 `window`、`workspace` 和 `facets`，并新增测试：

- 首屏 URL 仍为 `/api/usage-insights`。
- 选择 `/Users/example/project beta` 后，用 `new URL(url, 'http://local').searchParams` 断言 workspace 等于原始字符串。
- 模拟 config 返回 `workspace: '/config/default'` 后选择“全部”，断言新 URL `searchParams.has('workspace') === true` 且 `get('workspace') === ''`。
- 连续选择两个工作区，断言第一请求 signal 已 abort，后到的旧响应不能覆盖新标题。
- facets 中两个不同 cwd 都为 `label: 'app'` 时，两个 option 均显示完整 cwd；单一 label 保持短标签。
- 空 facets 和所选 workspace 的空报告不抛异常。

- [ ] **Step 2: 运行 Client 测试确认 RED**

Run: `node --test packages/usage-insights/test/client.test.mjs`
Expected: FAIL；尚无 workspace 控件、三态查询和重复标签处理。

- [ ] **Step 3: 实现查询构造与工作区控件**

在 `client.js` 增加 `buildQuery()`，按参数插入顺序使用 `URLSearchParams`：`window/format/table` 的 `null`、`undefined` 和空串表示省略；`workspace` 仅 `undefined` 表示省略，`null` 转为空字符串，因此显式全部可以生成 `workspace=`。

Panel 使用 `const [workspace, setWorkspace] = React.useState(undefined)`。`load()` 接收 `{windowKind, workspace}`，effect 依赖两者；refresh 传入同一组状态。保留现有 controller 和 serial，不新增第二套请求逻辑。

新增带本地化 label 的 select：选项为“全部工作区”及 `state.data.facets.workspaces`。控件实际值在初始状态使用响应 workspace，用户显式全部时使用空串。重复 label 的选项改用完整 cwd。

- [ ] **Step 4: 运行 Client 测试确认 GREEN**

Run: `node --test packages/usage-insights/test/client.test.mjs`
Expected: PASS，包括既有首屏 window、切换 window、连续刷新和英文无 CJK 测试。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && node packages/devkit/bin/dsh-devkit.mjs check packages/usage-insights`
Expected: 无格式问题；locale 和 Client 检查仍为 0 错误、0 警告。

### Task 4: 当前筛选的四种 CSV 下载

**Files:**
- Modify: `packages/usage-insights/client.js:34-154`
- Modify: `packages/usage-insights/client.js:502-649`
- Test: `packages/usage-insights/test/client.test.mjs`
- Test: `packages/usage-insights/test/host.test.mjs:357-416`

**Interfaces:**
- Consumes: Task 3 的 `buildQuery()` 和 ready 响应实际 `window/workspace`。
- Produces: `exportTable` 本地状态，取值仅 `summary | workspace | daily | sessions`。
- Produces: 同源下载链接，始终显式携带实际 `window`、`workspace`（全部为空串）、`format=csv` 和 `table`。

- [ ] **Step 1: 写导出 URL 与加载隔离失败测试**

新增“导出链接跟随 ready 响应和表选择”：响应给定 `window: '30d'`、`workspace: null`，选择 sessions 后找到下载 anchor 并断言：

```js
const params = new URL(anchor.props.href, 'http://local').searchParams;
assert.equal(params.get('window'), '30d');
assert.equal(params.get('workspace'), '');
assert.equal(params.get('format'), 'csv');
assert.equal(params.get('table'), 'sessions');
```

断言表选项严格为 `['summary', 'workspace', 'daily', 'sessions']`，不含 models/event-daily。另一用例使用带 Unicode 的实际 workspace，断言链接往返一致。点击 refresh 进入 loading 后，断言不存在带 `format=csv` 的旧下载链接。

- [ ] **Step 2: 运行 Client 测试确认 RED**

Run: `node --test packages/usage-insights/test/client.test.mjs`
Expected: FAIL；找不到导出选择或下载 anchor。

- [ ] **Step 3: 实现最小导出控件**

添加 `exportTable` state、双语 label/title、表 select 和普通 `<a href>`。href 使用 ready 响应中的实际 window/workspace，不使用正在编辑的旧本地筛选；`workspace: null` 必须传为空串。

保持 Host config 决定 analysis，不添加 analysis 参数或事件表。使用 Host 既有 `content-disposition`，不增加 Blob、CSV 拼接或文件系统逻辑。导出 title 明确“按当前筛选重新生成”，不承诺相同 `generatedAt`。

- [ ] **Step 4: 运行 Client 与 Host 导出测试确认 GREEN**

Run: `node --test packages/usage-insights/test/client.test.mjs packages/usage-insights/test/host.test.mjs packages/usage-insights/test/contract.test.mjs`
Expected: PASS；既有 sessions 全量明细、BOM、HEAD 和错误表测试不回归。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && node packages/devkit/bin/dsh-devkit.mjs check packages/usage-insights`
Expected: 0 错误、0 警告；diff 不含 events 或 JSON 下载代码。

### Task 5: 窗口内缺缓存警告

**Files:**
- Modify: `packages/usage-insights/client.js:34-154`
- Modify: `packages/usage-insights/client.js:605-704`
- Test: `packages/usage-insights/test/client.test.mjs`

**Interfaces:**
- Consumes: `report.coverage.withoutCacheRecordInWindow?: number`。
- Produces: 内部 `CoverageWarning({count, t})`；`count > 0` 时渲染 `role='alert'`，其他情况不渲染。

- [ ] **Step 1: 写警告出现与消失测试**

分别以 `withoutCacheRecordInWindow: 2`、`0` 和字段缺失渲染 ready 面板：

```js
assert.match(collectStrings(withMissing).join(' | '), /2/);
assert.equal(expandTree(withMissing).filter((n) => n.props?.role === 'alert').length, 1);
assert.equal(expandTree(withZero).filter((n) => n.props?.role === 'alert').length, 0);
assert.equal(expandTree(withoutField).filter((n) => n.props?.role === 'alert').length, 0);
```

英文 locale 下断言警告包含 `totals may be understated` 且全部渲染无 CJK；中文断言包含“总量可能偏低”。

- [ ] **Step 2: 运行 Client 测试确认 RED**

Run: `node --test packages/usage-insights/test/client.test.mjs`
Expected: FAIL；找不到 `role='alert'` 和新增双语提示。

- [ ] **Step 3: 实现 CoverageWarning 和词典**

新增词典键 `coverageMissing`：
- zh：`当前窗口有 {count} 个会话缺少投影缓存，总量可能偏低。`
- en：`Projection cache is missing for {count} session(s) in this window; totals may be understated.`

在统计卡前读取可选字段，仅有限数且大于 0 时渲染。警告不阻断报告和导出，不修改 coverage 数值。

- [ ] **Step 4: 运行 Client 测试确认 GREEN**

Run: `node --test packages/usage-insights/test/client.test.mjs`
Expected: PASS；字段缺失和 0 不报警，zh/en 键集一致。

- [ ] **Step 5: 审查检查点，不提交**

Run: `git diff --check && node packages/devkit/bin/dsh-devkit.mjs check packages/usage-insights`
Expected: 0 错误、0 警告。

### Task 6: 文档、全量验证与真实 Desktop 验收

**Files:**
- Modify: `docs/report-schema.md`
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Create: `docs/verification/2026-11-30-usage-insights-panel-smoke.md`

**Interfaces:**
- Consumes: Tasks 1-5 的实际代码、测试输出和真实 GUI 结果。
- Produces: 与实现一致的 HTTP/覆盖语义、使用说明、变更记录和可复核验收证据。

- [ ] **Step 1: 更新契约与使用文档**

在 `docs/report-schema.md` 写明 JSON 外层 `workspace/facets`、facets 不受过滤影响、`workspace=` 覆盖 config 表示全部，以及 `withoutCacheRecordInWindow` 与既有计数的包含关系。明确 CSV 是按筛选重新生成，schemaVersion 仍为 1。

在 README 只加入已经实现的筛选、四种 CSV 和警告用法；CHANGELOG 放入现有 Unreleased，不复制第二个段落。没有执行 GUI 前保留“真实 GUI 未验收”。

- [ ] **Step 2: 运行完整默认验证**

Run: `npm test`
Expected: `fail 0`，既有 2 个真实缓存用例仍按默认跳过；用实际输出更新测试计数，不预写固定总数。

Run: `npm run check && git diff --check`
Expected: 两个插件均 0 错误、0 警告，无 whitespace 错误。

- [ ] **Step 3: 审查默认路径与完整 diff**

Run: `git diff -- packages/usage-insights docs/report-schema.md README.md CHANGELOG.md`
Expected: 默认 projection 没有新增 `readSession()`；没有 events UI、价格、devkit、session-search 或 SDK 改动，没有个人会话正文。

- [ ] **Step 4: 取得真实安装的单独明确授权**

暂停并询问用户是否允许在本机 Desktop 安装/启用该插件。未同意或没有可用测试环境时：不得写 profile，verification 文档标记“未执行及原因”，本任务不得宣称 GUI 验收完成。

- [ ] **Step 5: 用户参与执行 Desktop 冒烟**

授权后运行只读指引：

Run: `node packages/devkit/bin/dsh-devkit.mjs install packages/usage-insights`

由用户在 GUI 安装/启用。逐项记录实际 DSH 版本、Host active、面板无 slot crash、工作区选择/全部清除/时间窗组合、四种 CSV 下载、sessions 全量行数、缺缓存警告、zh/en、亮暗主题、窄面板和 GET/HEAD。保存不含敏感正文的日志摘要和必要截图；未执行项写原因，不用 Web/ACP 替代 Desktop。

- [ ] **Step 6: 最终状态确认，不提交**

Run: `git status --short --branch`
Expected: 只包含本计划允许的源码、测试和文档变化，以及既有未跟踪文件；没有缓存、profile、下载 CSV 或截图误写入仓库。是否 commit/push 等待用户另行明确指示。

## Plan Self-Review

- Spec 的 facets、三态 workspace、四种 CSV、窗口内 coverage、双语、测试和 Desktop 验收分别由 Tasks 1-6 覆盖。
- Task 1 的 helper 和 coverage 字段、Task 2 的 JSON 外层、Task 3 的 `buildQuery()` 是后续任务唯一依赖接口，名称和 `null/undefined` 语义保持一致。
- `lib/export.js`、事件分析、价格、devkit、session-search 和 SDK 均不在 diff 范围内。
- 默认检查点不 commit；真实安装与最终提交分别需要独立明确授权。
