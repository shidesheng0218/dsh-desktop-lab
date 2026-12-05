# 用量报告导出契约

**`schemaVersion: 1`（默认投影）/ `schemaVersion: 2`（显式事件分析）**

这份文档是 `@local/dsh-usage-insights` 对外数据的稳定契约。面板、CLI 与导出都使用
`lib/report.js`，避免不同入口算出不同结果。

**稳定性承诺**：同一 schemaVersion 下，字段只增不改不删。删除、重命名或语义变更必须递增
schemaVersion。默认投影路径继续使用 v1；只有显式 `analysis=events` 才返回带嵌套
`eventAnalysis` 的 v2。

---

## 一、入口与参数

### 1. HTTP（Host 半边）

```
GET /api/usage-insights?window=<24h|7d|30d|all>&analysis=<projection|events>&format=<json|csv>&table=<表名>
```

| 参数 | 默认 | 取值与行为 |
|---|---|---|
| `window` | 插件 config 的 `window`（默认 `7d`） | `24h` `7d` `30d` `all`；非法值回退到 config 默认值 |
| `analysis` | `projection` | `projection` 使用零 I/O 投影缓存；`events` 通过 `readSession()` 读取完整日志 |
| `format` | `json` | `json` `csv`；非法值返回 400 |
| `table` | `summary` | `summary` `workspace` `daily` `sessions` `models` `event-daily`；非法值返回 400 |
| `workspace` | 插件 config 的 `workspace`；未配置时不限 | 按 header.cwd 精确过滤，两种 analysis 都可用；显式 `workspace=` 覆盖 config 并表示全部工作区 |
| `model` | 不限 | 按模型或 `provider/model` 过滤，仅 `analysis=events` 可用 |
| `since` | 不限 | 事件时间下界（含），毫秒时间戳或 ISO 日期，仅 `analysis=events` 可用 |
| `until` | 不限 | 事件时间上界（含），格式同上，且不得早于 since |

时间组合规则：显式 `since` 会替代 window 下界；单独显式 `until` 不套用 window 下界，表示“截至该时间”。
两者同时出现时按两个边界共同过滤。

`model`、`since`、`until` 在 projection 模式返回 400。`models`、`event-daily` 在非事件模式
也返回 400，而不是把缺数据当成服务器错误。

`HEAD` 与 `GET` 同状态码同响应头，但无响应体。JSON content-type 为
`application/json; charset=utf-8`；CSV 为 `text/csv; charset=utf-8`，并带
`content-disposition`。两种格式都有 `cache-control: no-store`。

错误统一为 `{ ok: false, message }`：400 = 参数或表选择错误；500 = 实际取数失败。

成功 JSON 的外层还包含实际生效的筛选和可选工作区：

```jsonc
{
  "ok": true,
  "window": "7d",
  "workspace": "/absolute/path/to/project", // 全部工作区时为 null
  "facets": {
    "workspaces": [
      { "cwd": "/absolute/path/to/project", "label": "project" }
    ]
  },
  "generatedAt": 1791183802786,
  "report": { "schemaVersion": 1 }
}
```

`facets.workspaces` 从一次 `listSessions()` 的**未过滤全集**派生，按 `cwd` 去重和字典序排序，不随当前 workspace 筛选缩小。`cwd` 是筛选值；`label` 仅用于显示，重复 label 由 Client 改用完整 `cwd` 区分。facets 是 HTTP 外层元数据，不进入共享 `report`，也不改变 schemaVersion。缺省请求继承 config.workspace，显式 `workspace=` 则覆盖它并表示全部；无匹配 workspace 返回空报告和完整 facets，不是 400。

### 2. CLI

```bash
node packages/usage-insights/test/report-real.mjs \
  [--window 24h|7d|30d|all] [--top 10] \
  [--pricing '<JSON>'] [--currency CNY] \
  [--workspace <cwd>] [--since <时间>] [--until <时间>] \
  [--format text|json|csv] [--table <表名>] [--out <文件>]

# --json 是 --format json 的别名，保留历史用法
```

CLI 直接读 `<DSH_HOME>/storages/session_projcache/sessions/*.json`，**不需要装插件**。
`--workspace` 按 cwd 精确过滤，`--since/--until` 按**会话创建时间**过滤。
`--model` 会明确失败：投影缓存没有模型维度，不能伪造模型分析。

CLI 的 JSON 外层多 `home`、`dir`、`skipped`；`report` 内部与 HTTP 的投影报告一致。

---

## 二、JSON 报告

### 1. 默认投影报告（v1）

```jsonc
{
  "schemaVersion": 1,
  "generatedAt": 1791183802786,
  "window": { "kind": "7d" },
  "currency": "CNY",
  "totals":   { /* 见下 */ },
  "cost":     { /* 见下 */ },
  "byWorkspace": [],
  "byDay":       [],
  "topSessions": [],
  "coverage": { "listed": 6, "inWindow": 6, "withoutCacheRecord": 0, "withoutCacheRecordInWindow": 0 },
  "sessions": [ /* 仅 includeSessions 时出现 */ ]
}
```

`totals` 包含 `sessions`、`sessionsWithUsage`、`liveSessions`、`openSteps`、`tokens`、`stats`。

`coverage.listed` 是当前 workspace 候选会话数，`inWindow` 是落在当前创建时间窗内的数量。`withoutCacheRecord` 统计候选全集内缺缓存记录；Host 可选提供的 `withoutCacheRecordInWindow` 只统计窗口内缺缓存记录，是前者的子集。CLI 未提供该字段时不会伪造为 0。新增字段是向后兼容的可选增量，默认投影报告仍为 `schemaVersion: 1`。

`tokens`：`uncachedInputTokens` `cacheReadTokens` `cacheWriteTokens` `outputTokens`
`billableInput`（前三者之和）`total`（billableInput + outputTokens）`cacheHitRate`
（cacheReadTokens / (cacheReadTokens + uncachedInputTokens)，分母不含 cacheWrite）。

`stats`：`turns` `steps` `llmMs` `toolMs` `wallMs` `decodeMs` `decodeTokens`。

默认 `cost` 在未配置价目表时为：

```json
{ "available": false, "currency": "CNY", "reason": "no-price-table" }
```

配置后为 `{ "available": true, "currency", "amount", "basis": "aggregate-single-rate", "price": {...} }`。
投影缓存没有模型维度，因此该路径按单条费率估算，不是账单。

### 2. 事件分析（v2）

v2 保留 v1 的投影字段，并新增 `eventAnalysis`。默认面板不需要读取它；只有显式请求事件模式
才产生：

```jsonc
{
  "schemaVersion": 2,
  "eventAnalysis": {
    "totals": {
      "sessions": 2,
      "attempts": 4,
      "tokens": { /* 与 v1 相同的 token 桶 */ },
      "lastActivity": 1791183802786
    },
    "byDay": [
      {
        "day": "2026-01-31",
        "attempts": 2,
        "tokens": {},
        "cost": { "available": true, "complete": true, "currency": "CNY", "amount": 0.0004 }
      }
    ],
    "byModel": [
      {
        "provider": "provider-a",
        "model": "model-a",
        "attempts": 2,
        "tokens": {},
        "cost": { "available": true, "complete": true, "currency": "CNY", "amount": 0.0004 }
      }
    ],
    "cost": {
      "available": true,
      "complete": false,
      "currency": "CNY",
      "amount": 0.0004,
      "basis": "model-rates",
      "unpricedModels": ["model-b"]
    },
    "budget": {
      "available": true,
      "period": "day",
      "limit": 10,
      "amount": 8.2,
      "currency": "CNY",
      "ratio": 0.82,
      "warning": true,
      "exceeded": false
    },
    "coverage": {
      "readSessions": 3,
      "indexedSessions": 2,
      "unreadableSessions": 1,
      "fullLogReads": 3,
      "incrementalFold": true,
      "rawEventsRetained": false
    }
  }
}
```

关键语义：

- `byDay` 按**事件实际发生日**聚合，不是会话创建日；最多保留最近 30 个有用量事件的日期。
- 同一 turn/step 的流式 usage 只保留最终样本；`llm/retry-started` 将前一样本结清保留，
  重试后的新样本再独立累加，避免重复或漏算。快照恢复也保留这种多 attempt 关系。
- `cost.complete=false` 表示部分模型没有价格；`unpricedModels` 列出它们，不能按 0 元静默处理。
- 没有任何价目表时，cost 与 budget 都以 `reason: no-price-table` 标记不可用。
- 预算支持 `day`（本地当天）、`week`（最近 7 个本地日）、`month`（本地当月），独立于报表时间窗。
  `warningThreshold` 默认 0.8，`ratio >= 1` 时 `exceeded=true`。只有成本完整时 budget 才可用。
- `fullLogReads` 明确记录官方 API 的完整日志读取次数。`incrementalFold=true` 只表示增量折叠，
  **不表示增量 I/O**。

### 3. 模型价目表

事件模式支持 `provider/model`、模型名和 default 回退：

```json
{
  "default": { "input": 2, "output": 8, "cacheRead": 0.2, "cacheWrite": 2 },
  "models": {
    "model-a": { "input": 1, "output": 4 },
    "provider-a/model-b": { "input": 3, "output": 6 }
  }
}
```

单位均为每 100 万 token。未配置某模型时进入 `unpricedModels`，其成本不参与合计，且
`cost.complete=false`。

---

## 三、CSV

### 1. 六张表

| 表 | 一行代表 | 需要的调用方式 |
|---|---|---|
| `summary` | 整个投影报告 | 默认 |
| `workspace` | 一个工作区 | 默认 |
| `daily` | 一个会话创建日 | 默认 |
| `sessions` | 一个会话 | 必须 `includeSessions` / `--table sessions` |
| `models` | 一个 provider/model | 必须 `analysis=events` |
| `event-daily` | 一个事件发生日 | 必须 `analysis=events` |

列名统一来自 `lib/report.js` 的 `TABLES`，JSON 与 CSV 不会分别定义。面板提供前四张投影表的下载入口；事件专用的 `models` 和 `event-daily` 仍只通过显式 API 请求使用。

下载语义是“按链接中的实际 `window/workspace` **重新生成**”，不是上一屏响应的字节快照，因此下载报告的 `generatedAt` 可以与面板不同。链接始终显式携带 window 和 workspace（全部工作区为 `workspace=`），不会因 config 默认值而改变筛选。默认投影报告保持 `schemaVersion: 1`，本次外层 facets 与 coverage 可选增量不改变 CSV 表结构。

### 2. 输出规则

**BOM**：CSV 以 UTF-8 BOM（`EF BB BF`）开头，便于 Excel 正确显示中文。程序化消费方需要
自行剥掉前三个字节；`Response.text()` 会自动剥 BOM，检查原始字节应使用 `arrayBuffer()`。

**公式注入防护**：以 `=` `+` `@` 或制表符/回车开头的单元格会添加前导单引号。`-` 开头
仅在不构成合法数字时才添加，因此 `-42` 和 `-1.5e3` 不会被误伤。

**RFC 4180 转义**：含 `"` `,` `\n` `\r` 的值整体加双引号，内部 `"` 双写。

### 3. 不静默截断或伪造数据

- `sessions` 缺少全量明细时抛错，不使用 topSessions 冒充全量。
- `models`、`event-daily` 缺少 `eventAnalysis` 时抛错；HTTP 在非事件模式返回 400。
- 单个会话事件日志不可读时计入 `unreadableSessions`，其余会话仍返回，不会假装索引完整。

---

## 四、已知限制

- 默认投影窗口按会话创建时间筛选；事件窗口按事件时间筛选。
- 投影数据与最后一次 checkpoint 一样旧（官方 write-behind 为 200 事件 / 5 秒）。
- 事件索引只保存游标、usage、时间、模型和路由，不保存消息正文；但官方 `readSession()`
  仍会读取完整日志，因此慢路径不能宣称零 I/O 或增量 I/O。
- 当前没有按 skill、subagent、MCP server 的归因，也没有预算硬阻断。
- 真实 GUI/Loader 安装与真实日志端到端仍需单独验证。

---

## 五、消费示例

```bash
# 默认投影：全部会话明细
node packages/usage-insights/test/report-real.mjs --window 30d --format csv --table sessions --out usage.csv

# 事件模式：按模型和实际事件时间获取
GET '/api/usage-insights?analysis=events&window=7d&model=model-a&format=csv&table=models'
```
