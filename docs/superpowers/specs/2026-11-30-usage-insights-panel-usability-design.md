# Usage Insights 面板可用性闭环设计

- 日期：2026-11-30
- 状态：已批准；Task 1–5 与默认验证完成，真实 Desktop 验收未执行（用户禁止安装）
- 目标宿主：DeepSeek Harness Desktop 0.2.2-rc.5
- 调研依据：`docs/functional-optimization-research-2026-11-30.md`

## 1. 目标

在不引入新数据源、不增加运行时依赖、不改变默认投影读取方式的前提下，把现有 Host 能力补成可用的面板闭环：

1. 用户可以按工作区筛选报告。
2. 用户可以导出当前筛选条件下的四种 CSV 表。
3. 用户可以看见当前窗口内有多少会话缺少投影缓存，知道总量可能偏低。
4. 用真实 Desktop 验证安装、加载、筛选和下载，而不只依赖模拟测试。

成功标准是“默认测试与静态检查通过 + 新增交互测试通过 + 真实 Desktop 验收通过”。未完成最后一项时，可以继续标注代码测试通过，但不得宣称本迭代已完成真实 GUI 验收。

## 2. 约束

- 保持 Node.js >= 22.15、ESM、React `createElement` 和无 Client 构建步骤。
- 默认报告继续使用 `sessionProjectionCache.cachedSnapshot()`；不得因为 facets 或 coverage 增加完整日志读取。
- 不新增第三方依赖，不修改 DSH 官方包，不自动写 DSH profile。
- `report.schemaVersion` 保持 1；新增字段必须是可选、向后兼容的增量。
- JSON 与 CSV 继续共用 `lib/report.js` 和 `lib/export.js` 的既有实现。
- 所有新增可见文案同时提供 zh/en；英文渲染不得泄漏中文字符串。

## 3. 范围

### 3.1 本迭代包含

- Host 返回未过滤的 workspace facets 和实际生效的 workspace。
- Client 增加工作区选择，复用现有请求取消和代际隔离。
- Client 增加 summary/workspace/daily/sessions 四种 CSV 下载入口。
- Host 增加 `coverage.withoutCacheRecordInWindow`，Client 显示缺缓存警告。
- 相应 Host、Core、Client、Contract 测试和使用文档。
- 用户明确参与的真实 Desktop 手动验收。

### 3.2 明确不包含

- events 开关、模型/实际事件日/预算视图和事件索引持久化。
- 价格配置页、价格来源元数据和价格语义调整。
- JSON 下载、HTML/PDF、云分享和自动后台刷新。
- Top sessions 跳转、系统通知、成本归因和预算硬阻断。
- session-search、SDK、devkit compat 或脚手架改动。
- 对 `client.js` 做与本功能无关的大规模重构。

## 4. Host 与报告契约

### 4.1 一次列表读取同时产生 facets 和过滤结果

`collectReport()` 先调用一次 `ctx.sessionQuery.listSessions()` 得到 `allRecords`，再分两步处理：

1. 从全部有效 `record.header.cwd` 派生去重、稳定排序的 workspace facets。
2. 按请求参数或插件 config 中的 workspace 精确过滤，继续现有投影和报告流程。

facets 只包含有意义的首级字段，并按 `cwd` 字典序稳定排序：

```json
{
  "workspaces": [
    { "cwd": "/absolute/path/to/project", "label": "project" }
  ]
}
```

- `cwd` 是筛选值和唯一标识；空字符串及非字符串不进入 facets。
- `label` 使用当前工作区标签语义，仅用于显示；同名目录仍由完整 `cwd` 区分。
- facets 不受当前 workspace 过滤影响，否则选中后下拉列表会丢掉其他选项。
- 不增加工作区 token、会话数等额外聚合，避免扩大本次范围。
- 绝对路径已经存在于当前报告和导出中，本设计不引入新的数据类别。

内部 `collectReport()` 可返回 `{ report, facets }`；CSV 路由只使用 `report`，不额外执行列表读取。

### 4.2 JSON 外层增量

成功 JSON 响应增加两个外层字段，既有 `report` 结构保持独立：

```json
{
  "ok": true,
  "window": "7d",
  "workspace": "/absolute/path/to/project",
  "facets": {
    "workspaces": [
      { "cwd": "/absolute/path/to/project", "label": "project" }
    ]
  },
  "generatedAt": 1791183802786,
  "report": { "schemaVersion": 1 }
}
```

- 未限制工作区时 `workspace` 为 `null`。
- `window` 和 `workspace` 表示 Host 实际生效的值，包括来自 config 的默认值。
- facets 是 HTTP 外层元数据，不加入 `report`，因此不改变面板、CLI 和导出共享的报告所有权。
- CSV 响应体、文件名和六张表定义不变。

### 4.3 窗口内缺缓存计数

保留现有 `coverage.withoutCacheRecord` 的语义：它表示当前 workspace 候选集合中缺缓存的数量，不限于窗口内。

新增：

```json
{
  "coverage": {
    "listed": 10,
    "inWindow": 4,
    "withoutCacheRecord": 6,
    "withoutCacheRecordInWindow": 2
  }
}
```

实现时在 `lib/core.js` 提取与 `filterByWindow()` 共用的创建时间判断 helper。Host 在一次收集中固定 `now`，用它统计缺缓存且落在窗口内的记录，并将同一个 `now`、`windowKind` 和计数传给 `buildReport()`。不得复制一套不同边界的时间窗规则，也不把内部缓存标记泄漏到 sessions 导出形状。

`buildReport()` 只在调用方提供该整数时添加新字段，因此 CLI 和旧调用方不需要伪造数据。`withoutCacheRecordInWindow` 是 `withoutCacheRecord` 的子集，缺缓存会话仍按现有行为保留在报告中，但聚合值可能偏低。

## 5. Client 交互与状态

### 5.1 工作区筛选

Panel 增加可清空的 workspace 选择：

- 初始本地值为 `undefined`，首屏不发送 `window/workspace`，继续让 Host config 决定默认值。
- 用户选择工作区后发送精确 `workspace=<cwd>`；选择“全部工作区”后本地值为 `null`，显式发送 `workspace=` 以覆盖可能存在的 config.workspace。
- `windowKind` 的现有语义不变，工作区切换不得重置用户已选时间窗。
- 使用 `URLSearchParams` 统一构造查询，覆盖空格、Unicode 和特殊字符路径。
- 选项优先显示 `label`；同一响应中存在重复 label 时显示完整 `cwd`，避免两个同名项目无法区分。
- 控件有本地化 label，选中值和清除操作可键盘完成。

数据请求统一接收 `{ windowKind, workspace }`，沿用同一个 `AbortController` 和 `requestSerial`。任一筛选变化都会取消旧请求，只有最新请求可以更新状态。effect cleanup 继续 abort 活跃请求。

如果 config 或旧链接选择了当前没有会话的 workspace，Host 返回空报告和完整 facets，不把它改成 400；Client 保持当前筛选，不把空数据误认为 Host 故障。

### 5.2 当前筛选 CSV 导出

头部增加导出表选择和下载链接，候选仅限：

- `summary`
- `workspace`
- `daily`
- `sessions`

导出 URL 根据**当前 ready 响应中实际生效的** `window/workspace` 构造，始终携带 `window` 和 `workspace`（全部工作区时 `workspace=` 为空），并添加 `format=csv&table=<选择>`。这样即使 config.workspace 有默认值，导出也不会误回退到该工作区。不直接读取可能正在变化的旧本地状态；加载或错误状态不展示可用下载入口。

下载使用普通同源链接，复用 Host 已有的 `content-disposition`、UTF-8 BOM、公式注入防护和错误状态，不在浏览器重新实现 CSV 聚合或序列化。`sessions` 继续由 Host 设置 `includeSessions=true`，不得用 `topSessions` 替代。

导出语义是“按当前筛选重新生成”，不是“下载上一屏的字节快照”。两次请求的 `generatedAt` 可以不同；UI 用 title/说明明确这一点，不承诺与面板时间戳完全一致。

本迭代不新增 analysis 控件。请求保持当前 Client 行为，让 Host config 决定 analysis；UI 不提供 models/event-daily 等事件专用表。

### 5.3 缺缓存警告

当 `withoutCacheRecordInWindow > 0` 时，在统计卡前显示本地化警告：

- zh：说明当前窗口有 N 个会话缺少投影缓存，总量可能偏低。
- en：表达相同含义，不把缺缓存描述成零用量或读取失败。

字段缺失或数值为 0 时不显示警告，以兼容旧 Host。警告不阻断查看和导出；导出的 coverage 仍保留真实计数。

## 6. 错误处理与兼容性

- `listSessions()` 的整体失败继续返回现有 500 JSON；单会话投影读取失败继续隔离并计数。
- 未知 format/table 继续返回 400，Client 只生成合法表名。
- 空 workspace 查询等价于未筛选；非空值继续精确匹配。
- 新字段均为可选增量，`schemaVersion` 不递增；已有键的名称和语义不变。
- 不为下载重新引入 Blob、文件系统写权限或外部网络请求；下载仅发起当前同源 API 请求，并遵循连接层的既有认证和暴露边界。
- 不宣称浏览器 abort 能取消 Host 已开始的底层工作；本迭代只保证过期响应不覆盖新界面。

## 7. 文件范围

预计修改：

- `packages/usage-insights/index.js`：facets、实际 workspace、窗口内 coverage、响应装配。
- `packages/usage-insights/lib/core.js`：共享创建时间窗口判断。
- `packages/usage-insights/lib/report.js`：可选 coverage 字段。
- `packages/usage-insights/client.js`：筛选、导出、警告和 zh/en 词典。
- `packages/usage-insights/test/{core,host,client,contract}.test.mjs`：回归与契约测试。
- `docs/report-schema.md`：HTTP 外层 facets/workspace 和 coverage 语义。
- `README.md`、`CHANGELOG.md`：仅记录实际交付和实际验证状态。

`packages/usage-insights/lib/export.js` 原则上不改。真实验收后另新增一份 verification 记录；未执行时不得预写通过结论。

## 8. 测试设计

### 8.1 Host / Core

- facets 来自未过滤全集，去重、排序稳定，排除非法 cwd。
- 过滤前后只调用一次 `listSessions()`；选择 workspace 后报告只含目标记录。
- 窗口内、窗口外和边界时间的缺缓存计数正确，并满足 `withoutCacheRecordInWindow <= withoutCacheRecord`。
- 24h/7d/30d/all 与非法窗口的现有行为不回归。
- CSV 四种表保留当前 window/workspace；sessions 是全量明细。
- JSON 旧字段不变，新字段存在时形状正确；CSV 不需要 facets。

### 8.2 Client / Contract

- 首屏省略筛选参数；选择、切换和清除 workspace 的 URL 正确。
- 工作区与时间窗组合正确，特殊字符被安全编码。
- 连续切换任一筛选都会 abort 旧请求，旧响应不能覆盖新报告。
- 同名工作区可区分；空 facets 和空结果不抛异常。
- 四种导出链接包含当前实际筛选；加载/错误态没有可误点的旧导出链接。
- 缺缓存警告在正数时出现、0 或字段缺失时消失，zh/en 文案一致。
- locale 键集一致，英文结果无中日韩字符，渲染不出现字面颜色。
- `schemaVersion` 和既有 JSON/CSV 键集保持契约；新增 coverage 字段有独立冻结测试。

新测试先确认在旧实现上失败，再写最小实现使其通过。默认测试不得读取个人 `~/.dsh`。

## 9. 真实 Desktop 验收

官方资料说明 Electron Desktop 使用应用持有的保留 Desktop profile，而不是可直接等同于 CLI 自定义 profile。故本迭代不编造 `DSH_HOME` 隔离方案，也不自动安装或修改 profile。

执行阶段必须先得到用户对真实安装操作的明确同意，再由用户在 Desktop GUI 中按 `dsh-devkit install` 的指引操作。优先使用用户自行准备的非敏感测试环境；如果没有可用于测试的 Desktop 环境，则保留“GUI 未验收”，不得用 Web/ACP 结果替代。

验收记录包含：

1. 实际 DSH 版本、插件路径、bundle 启用和 Host active 状态。
2. 面板打开无 slot crash，Client console 无模块同步失败。
3. 工作区选择、切换、清除与时间窗组合正确。
4. 四种 CSV 均验证一个典型下载；sessions 行数与当前窗口全量明细一致，中文和公式注入防护不回归。
5. 构造或选择缺缓存数据时警告正确；无缺失时无警告。
6. zh/en、亮/暗主题、窄面板无阻断性错误；GET/HEAD 状态符合契约。
7. 保存不含敏感会话正文的版本、日志摘要和必要的截图证据。

只有实际执行的步骤才能标为通过，跳过项必须写明原因。

## 10. 完成定义

- 新增回归测试经历 RED → GREEN，`npm test` 全部默认用例通过。
- `npm run check` 对 usage-insights 和 session-search 均为 0 错误、0 警告。
- 默认投影路径没有新增 `readSession()` 或其他完整日志 I/O。
- 文档、报告契约和实际行为一致，没有未经验证的 GUI 或兼容声明。
- 真实 Desktop 验收按第 9 节留下证据；否则明确保留未完成状态。
- 不修改既有未跟踪的 `.progress.md`、`NEXT_STEPS.md`，不提交或推送，除非用户另行明确要求。
