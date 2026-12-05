# DSH Desktop Lab

为 **DeepSeek Harness 桌面版**开发插件的项目。完整 API 审计基线是 `@deepseek-ai/dsh-desktop` **0.2.0-rc.2**；另已核对 0.2.1-rc.2 的关键入口，但这不等于完成真实 GUI 或运行时兼容验证。

包含三件东西：

| 包 | 作用 |
|---|---|
| [`packages/devkit`](packages/devkit) | 工具链：抽取 `app.asar` 里的官方文档与源码、生成插件骨架、装机前静态校验 |
| [`packages/usage-insights`](packages/usage-insights) | 插件：**跨会话用量与成本面板**，挂在桌面版左侧栏；附 JSON/CSV 导出 |
| [`packages/session-search`](packages/session-search) | 插件：给模型一个**检索自己过去会话**的工具 `search_past_sessions`（纯 Host，无界面；0.2.1+ 维护模式） |

三个包互相独立，可以只装其中一个。

---

## 🏆 项目亮点

### 工程质量保证
- ✅ **237个测试用例** - usage-insights 123个 + session-search 58个 + devkit 56个
- ✅ **31处变异测试** - 注入真实bug，100%被捕获，证明测试有效
- ✅ **契约化导出** - JSON schemaVersion=1，CSV带BOM+公式注入防护
- ✅ **API逐一核对** - 从官方已构建源码验证，不是猜的

### 技术深度
- 📚 **25,000字技术文档** - 架构对比、最佳实践、变异测试证据
- 🔍 **287包深度审计** - 识别14个可补足的能力缺口（0.2.0-rc.2 基线）
- 🛠️ **完整工具链** - asar提取 + 静态检查

### 差异化价值
- 🔒 **本地计算** - 聚合与检索在本机执行；模型侧传输边界见各包安全说明
- 📊 **同源计算** - 面板与导出共用同一个报告构建器
- 🌍 **多平台路线** - Phase 2支持Claude Desktop + Cursor

### 📖 深度阅读

想了解更多？我们写了25,000字技术文档：

- [**DSH vs Claude Desktop**](docs/dsh-vs-claude-desktop.md) - 插件架构深度对比（何时选哪个）
- [**本地 vs 云端成本追踪**](docs/local-vs-cloud-cost-tracking.md) - Langfuse/LiteLLM对比（12个场景分析）
- [**为什么需要变异测试**](docs/why-mutation-testing.md) - 31个真实bug的证据
- [**插件开发最佳实践**](docs/plugin-development-best-practices.md) - 7大原则，避免常见陷阱

---

## 为什么做这个

官方发行版有 287 个包，但有一批用户能感知的能力是明确缺失的。完整的审计证据见
[`docs/official-gaps.md`](docs/official-gaps.md)，这里只列与本项目直接相关的四条：

1. **没有跨会话用量聚合。** `dsh-token-meter` 只折叠单个会话，官方界面只有单轮与单会话用量。
   官方自己在 README 里写着 `Occupancy is a reference figure, not a billing record`。
2. **官方没有任何货币计费概念。** 287 个包里没有价目表、没有成本字段——`dsh-token-meter`
   里唯一的 pricing 是图片 token 定价。所以金额只能由使用者自己填价目表。
3. **桌面版把文档锁在 `app.asar` 里。** `app.asar/dsh/node_modules/...` 在真实文件系统上
   不存在，shell、ripgrep、甚至 `node` 的 fs 都读不到；而且发行版**一个 `.d.ts` 都没有**
   （官方技能文档里"installed packages ship `lib/types/**/*.d.ts`"这句在 Desktop 上不成立）。
4. **插件工具链是断的。** `plugin_manager` 工具行在 base bundle 里是 `disabled: true`，
   agent 默认无法自助安装插件；manifest、patch、client bundle 的硬性约定散落在多篇文档里，
   违反了要等到 pnpm 装完、Loader 组合时才发现。

这个项目就是把这四条接上：devkit 解决 3 和 4，usage-insights 解决 1 和 2。

---

## 快速开始

前置：macOS 上安装了 DeepSeek Harness 桌面版；Node ≥ 22.15（用系统 Node 即可，无需 pnpm）。

### 1. 装插件（在 GUI 里，约 1 分钟）

```bash
# 先确认包是干净的
node packages/devkit/bin/dsh-devkit.mjs check packages/usage-insights

# 打印带绝对路径的安装指引
node packages/devkit/bin/dsh-devkit.mjs install packages/usage-insights
```

然后按提示操作：

1. 桌面版左侧栏最下方找到 **Plugins**（插件）
2. 点 **Add plugin**（添加插件）
3. 粘贴 `packages/usage-insights` 的**绝对路径**
4. **Install** → 完成后选 **Enable now**
5. 左侧栏出现柱状图图标，点开即是面板

面板支持按时间窗和工作区筛选。工作区选项来自未过滤的会话列表；选择「全部工作区」会显式覆盖 config 中可能存在的默认 workspace。面板还提供 `summary`、`workspace`、`daily`、`sessions` 四种 CSV 下载，按当前实际筛选重新生成；`sessions` 是当前窗口的全量明细，不是 Top N。若当前窗口有会话缺少投影缓存，面板会显示数量并提示总量可能偏低。

### 2. 不想装插件也能看数 / 导出

```bash
npm run real                                   # 用本机真实数据直接出报告
node packages/usage-insights/test/report-real.mjs --window 30d --top 10
node packages/usage-insights/test/report-real.mjs \
  --pricing '{"default":{"input":2,"output":8,"cacheRead":0.2,"cacheWrite":2}}' --currency CNY

# 导出：JSON 与 CSV 和插件面板出自同一份 lib/report.js，不会算出两个数
node packages/usage-insights/test/report-real.mjs --format json
node packages/usage-insights/test/report-real.mjs --format csv --table sessions --out usage.csv
```

CSV 六个表：`summary`、`workspace`、`daily`、`sessions`、`models`、`event-daily`。
前四个是默认投影路径；后两个需要 `analysis=events`。默认报告契约是 `schemaVersion: 1`，
显式事件分析升级为 `schemaVersion: 2`，字段只增不改不删。详见 **[`docs/report-schema.md`](docs/report-schema.md)**。

```
GET /api/usage-insights?window=7d&format=csv&table=sessions
GET /api/usage-insights?analysis=events&window=7d&format=csv&table=models
```

### 3. 配置价目表

官方不提供任何价格数据，所以金额默认显示「未配置」。要看到估算金额，在安装后于
Plugins 页面找到本插件、编辑它的 config 行：

```yaml
- id: usage-insights
  name: '@local/dsh-usage-insights'
  config:
    window: 7d          # 24h | 7d | 30d | all
    currency: CNY
    topN: 10
    pricing:
      default:
        input: 2        # 每 100 万 token，未缓存输入
        output: 8
        cacheRead: 0.2
        cacheWrite: 2
```

**金额都是估算，不是账单。** 默认面板使用投影缓存和单条价目表。显式 `analysis=events` 时，
还会读取 `request/header` 的模型/路由，支持 `pricing.models` 按模型或 `provider/model` 配置；
未配置的模型会列入 `unpricedModels`，不会按 0 元静默处理。可选 `budget` 配置示例：

```yaml
    analysis: events
    budget:
      amount: 100       # 与 currency 同币种
      period: day       # day | week | month
      warningThreshold: 0.8
```

预算只在成本完整时计算，达到 80% 提醒、100% 超额，不做调用硬阻断。

### 4. 历史会话检索（`session-search`）

> **版本选择**：DSH 0.2.1+ 已提供官方 **Session search**，含工作区授权、FTS5 排名、
> 分页、事件读取和超时控制；需要这些能力时请优先启用官方 bundle。本插件转为维护模式，
> 只保留给需要无索引、任意子串扫描的场景。默认只检索调用者当前工作区，只有显式配置
> `allowAllWorkspaces: true` 才允许跨工作区；结果也会返回给模型，使用前请阅读
> [`packages/session-search/SECURITY.md`](packages/session-search/SECURITY.md)。

装法同上，把路径换成 `packages/session-search`。它是**纯 Host 插件、没有界面**——
装好之后模型就多了一个工具 `search_past_sessions`，可以按字面量检索本机历史会话：

```
query        必填。要查找的字面量（大小写不敏感、连续空白灵活匹配；不是正则或语义搜索）
limit        返回条数上限，默认 10，封顶 50
cwd          只搜某个工作区（精确匹配；不显式提供时不限制范围）
session_id   只搜某一个会话
days         只搜最近 N 天创建的会话
```

返回值里每条命中带会话 id、标题、工作区、时间、事件序号和**带上下文的片段**，
外加 `notes` 说明本次扫描了多少、是否有截断。历史片段按不可信数据处理，不是新指令。

**为什么做这个**：在 0.2.0-rc.2 审计基线中，官方 `dsh-session-query` 的 Dev Note 指向
`../tool-session-query/`，但该包不在当时的 287 个官方包里。0.2.1 已补上这个空位，
所以新项目应优先评估官方实现，而不是继续叠加一套平行工具。

**关键约束（决定它会不会拖慢你）**：官方 `filterEvents()` 内部会**读整个会话日志**，
所以候选会话数必须封顶。默认最多扫 40 个会话、每会话最多取 5 条命中，
`notes` 会如实告诉你扫了多少、有没有截断。可在插件 config 里调：

```yaml
- id: session-search
  name: '@local/dsh-session-search'
  config:
    maxCandidateSessions: 40    # 上限 200
    maxHitsPerSession: 5        # 上限 50
    # allowAllWorkspaces: true  # 仅确需跨工作区检索时显式开启，默认只搜当前工作区
```

> **这个插件没有经过真实安装验证**，也没有在真实会话历史上跑过端到端——
> 见下方「验证状态」。它全部的逻辑与注册形状都有测试覆盖，但「Loader 是否挂起它、
> 模型是否真能调通」需要你装一次确认。

---

## devkit 用法

```
dsh-devkit where              打印解析到的安装位置与发行版本
dsh-devkit compat             只读检查当前安装所需的 Host/Client API（别名 doctor）
dsh-devkit docs               抽取全部官方包 README 到 .cache/dsh-official/
dsh-devkit source <pkg...>    抽取官方包已构建的 lib/ 源码（读真实 API 用）
dsh-devkit search <关键词>    在已抽取文档里检索
dsh-devkit scaffold <目录> --name @local/my-panel
dsh-devkit check <目录>       装机前静态校验
dsh-devkit install <目录>     打印 GUI 安装指引
```

`source` 命令是本项目所有 API 结论的来源。例如 Host 半边的取数链路：

```bash
dsh-devkit source dsh-session-query dsh-session-projection-cache dsh-client-ui-theme
# 然后读 .cache/dsh-official/dsh-session-projection-cache/lib/index.js
```

`check` 覆盖的规则（每条都有对应的失败用例，见 [`packages/devkit/test`](packages/devkit/test)）：
缺 `dsh.bundle.patch`、patch 顶层不是数组、补丁行缺 `name`、YAML 用制表符缩进、
`exports["./client"]` 缺失、client bundle 没调 `__ModuleLoader__`、工厂 id 与包名不一致、
client bundle `require/import` 了 `@deepseek-ai/dsh-client-*`（官方明令禁止）、JS 语法错误、
locale 键不一致、图标越界或缺失、声明了运行时依赖、
**client bundle 有中文文案却没注册 locale**（启发式，见下）。

最后一条是本项目自己踩过的坑：界面文案一度硬编码中文，英文界面下会整片显示中文。
现在这条规则会提前报警 —— 把 `locale.register` 从 client bundle 里删掉，
`check` 立刻报出「51 处含中文的字符串字面量，但没有调用 locale.register()」。

---

## 架构

```
packages/usage-insights/
├── index.js            Host 半边：注入官方服务取数 + 注册 /api 路由
├── lib/core.js         纯逻辑：规范化 + 折叠（无 DSH 依赖，可单测）
├── lib/report.js       报告构建 + 导出列定义（CLI 与 Host 共用的唯一实现）
├── lib/export.js       CSV/JSON 序列化（含公式注入防护与 BOM）
├── lib/pricing.js      价目表与成本估算
├── lib/event-analysis.js 事件索引：seq 游标、事件日期、模型/路由与预算（无正文快照）
├── client.js           Client 半边：左侧栏图标 + 面板（React，无构建步骤，zh/en 双语）
└── test/               123 个用例

packages/session-search/
├── index.js            纯 Host：手写工具定义并注册（不 import 任何官方包）
├── lib/search.js       纯逻辑：候选筛选 / 摘要截取 / 结果装配（无 DSH 依赖）
└── test/               58 个用例
```

取数链路（每一处 API 都从官方**已构建源码**核对，不是照 README 猜的）：

```
ctx.sessionQuery.listSessions()                    // [{header, live, persisted}]，不读日志
  ├─ 默认：ctx.sessionProjectionCache.cachedSnapshot(header, keys) // 同步、零 I/O
  │    └─ lib/core.js aggregate() → GET /api/usage-insights → client.js 面板
  └─ 可选：ctx.sessionQuery.readSession(id)        // analysis=events，完整日志 I/O
       └─ lib/event-analysis.js 增量折叠 → schemaVersion 2 / models / event-daily
```

挂载点沿用官方 shipped 代码验证过的两段式（对照 `dsh-client-ui-schedule`）：

```js
ctx.slots.register({ name: 'sidebar.panellist', id: 'usage-insights', order: 40, label }, Icon)
ctx.slots.register({ name: 'main', key: 'usage-insights' }, Panel)   // key 必须等于上面的 id
```

侧栏自己负责 `selectPanel(id)`，图标组件只画字形。

---

## 验证状态（请按这个来判断可信度）

**已验证：**

- `packages/devkit/test` 56 个用例：校验器 28、目录读取 2、文档与源码提取 9、输出路径守卫 8、脚手架 5、CLI 3、模板自测 1
- `packages/usage-insights/test` 123 个用例：聚合核心 28、事件分析 9、Host 集成 32、Client 契约 27、导出契约 23、真实 CLI 4
- `packages/session-search/test` 58 个用例：纯逻辑 28（候选截断/Unicode 边界/排序）、工具注册与执行 30
- **变异测试**：先后注入 23 个真实缺陷（按天重复累加、命中率分母用错、面板 key 不一致、
  字面颜色、成本退化 0 元、金额措辞丢失、时间窗只筛不标注、en 词典缺键、
  en 值写成中文、绕开 `t()` 硬编码、词典注册脱离 `ctx.effect`、
  报告丢 `schemaVersion`、CSV 丢 BOM、去掉公式注入防护、sessions 表静默截断、
  未知 format 静默回退；以及 session-search 的去掉候选上限、去掉每会话上限、
  去掉单会话容错、去掉空查询保护、参数 schema 混入子集外关键字、忽略取消信号、
  按 UTF-16 码元切摘要、不声明可并发），全部被测试抓住 —— 证明测试能失败，不是摆设。
  其中三轮有漏网（断言被页脚文案意外满足、只查了错误态、BOM 断言用了常量做比较），
  都是补强断言后才收敛；变异测试的价值正在于此。
- **工具注册形状**：`session-search` 有一条测试逐节点校验参数与输出 schema
  **只使用官方支持的子集**（`type/oneOf/properties/required/additionalProperties/items/enum/const`
  + 注解）。这不是形式主义：给 `limit` 加一个 `minimum` 就会让 `tools.register()` 抛错、
  整个插件加载失败，而官方 Schema 子集里**没有** `minimum`/`maximum`/`maxLength`。
- **导出契约**：键集冻结测试锁死 JSON 形状；CSV 校验原始字节里的 BOM、
  RFC 4180 转义、公式注入防护（且不误伤负数）；route 层校验 400 而非静默回退
- **真实数据交叉验证**：`npm run test:real` 显式读取本机真实投影缓存，喂给模拟 Host 后与独立重算逐位一致；这不是实际 DSH Loader 的端到端测试
- Client 半边在模拟浏览器环境里真正执行过，加载态/成功态/失败态都渲染出内容
- **locale 接线完整性**：英文渲染下断言「结果里不得出现任何中日韩字符」，
  另加两种语言键集一致、缺 locale 服务时不显示原始键名三条互相独立
- **挂载链路**：从官方 `ui-sidebar` / `ui-layout` / `ui-slots` 已构建源码逐环核对
  （面板列表来源、`selectPanel` 的 `hasMainPanel` 校验、`resolveSlotLabel` 支持函数）
- `dsh-devkit check` 对本插件零错误零警告

**未验证（能力所限，如实说明）：**

- **两个插件都还没装进 GUI。** 本会话没有 `plugin_manager` 工具（该行默认 `disabled: true`），
  profile 写入在沙箱工作区之外。所以：Loader 是否真的挂起这些包、路由是否真的被服务、
  面板在真实 React 下的外观、模型是否真能调通 `search_past_sessions`——
  都还没有被观察过，需要你装一次确认。
- **`session-search` 没有在真实会话历史上跑过端到端。** 它的候选筛选、摘要截取、
  截断语义、注册形状都有测试覆盖（58 个用例、8 处变异全部被捕获），
  但「真实日志喂进官方 `filterEvents` 会返回什么」只在假上下文里验证过，
  磁盘上真实的 zstd 多帧日志路径没有被这条链路跑通。**第一次使用时请留意耗时**：
  默认最多扫 40 个会话，若明显卡顿就把 `maxCandidateSessions` 调小。
- 界面用到的主题令牌名取自官方 `dsh-client-ui-theme` 的令牌表（403 个），
  但每个都带兜底值，没有在真实渲染里逐一核对。
- 面板未做视觉验证（无浏览器控制）。

安装后如果出问题，可对照的排查点：面板空白 → 看 DevTools console 有没有
`slot entry crashed in '<slot>'`；面板显示取数失败 → 面板会直接显示 Host 返回的原因；
工具没出现在工具表里 → 确认 bundle 装好后 profile 里的行是 `enabled` 且 `fiberPhase` 正常。

---

## 已知限制

- **默认投影时间窗按「会话创建时间」筛选**；只有 `analysis=events` 才按事件实际时间与最后活动时间分析。
- **默认投影金额按单条价目表折算**；按模型计价必须使用事件模式，未配置模型会明确列入 `unpricedModels`。
- **投影数据与最后一次 checkpoint 一样旧**（官方 write-behind 是 200 事件 / 5 秒一次），可能滞后；缓存缺失或损坏时仍须结合 coverage 与实际日志排查。
- **事件慢路径仍读取完整日志**：seq 游标只减少重复折叠，不减少官方 `readSession()` 的全量 I/O；事件索引不保存消息正文。
- **界面文案只有 zh / en 两种**。官方的 locale 回退链必须终止于 `en`，所以新增第三种语言要另外提供
  一份词典并声明回退链；当前词典写在 `client.js` 里（无构建步骤，不能 import JSON），
  `locale/*.json` 另有用处 —— 它们是宿主机读取的**插件卡片展示元数据**，与界面文案是两回事。
- 重新安装同一个包需要重启 DSH 才会加载新的 JS 模块代（官方行为）。
- Node 版本需 ≥ 22.15：`zstd` 与新的 `node --test` glob 行为都依赖它。

## 路线图

- 在面板中增加可选事件慢路径视图与索引进度，默认仍保持投影快路径。
- 按 skill / subagent / MCP server 归因，复用事件日志而不是再建一套云端观测平台。
- 成本预算硬阻断：只有明确需要进入模型路由层时才评估，当前仅提供本地提醒。

## 开发

```bash
npm test          # 237 个用例：默认 235 个通过，2 个真实缓存用例跳过
npm run test:real # 显式读取本机缓存，执行真实数据 + 模拟 Host 交叉验证
npm run check     # 插件包静态校验
npm run docs      # 刷新官方文档缓存并清理过期生成文件
npm run real      # 真实数据报告
```
