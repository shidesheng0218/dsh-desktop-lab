/**
 * Host 半边：跨会话用量与成本面板的数据供给。
 *
 * 取数路径（每一处 API 都从官方已构建源码里核对过，不是照 README 猜的）：
 *
 *   await ctx.sessionQuery.listSessions()
 *     → [{ header: {id, formatVersion, createdAt, cwd, isSeeded, ...}, live, persisted }]
 *       按最新在前排序；header 是不读日志的会话头。
 *
 *   ctx.sessionProjectionCache.cachedSnapshot(header, keys)   // 同步，零 I/O
 *     → { asOfSeq, values: { tokenUsage, sessionStats, title, contextPressure } } | undefined
 *       值已解包（不是 {ver, seq, val}）；读取的是 storageDomain 的内存表，
 *       与官方会话列表看到的是同一份事实，只是「与最后一次 checkpoint 一样旧」。
 *
 * 供数路径：连接层的 exact Fetch 路由。官方 dsh-session-log-export 用同一条路
 * 把会话 ZIP 递给浏览器（`GET /api/session.export`），这里照做。
 * 注意 assertFetchRoute 要求路径必须落在 `/api/` 之下，否则注册时直接抛错。
 *
 * 为什么不在 Host 侧做任何会失败的事：apply() 抛异常会拖垮整个 profile，
 * 所以取数失败被折成 HTTP 500 + JSON 错误体，面板能显示原因并重试。
 */
import { isCreatedAtInWindow, normalizeSession } from './lib/core.js';
import { UsageEventIndex } from './lib/event-analysis.js';
import { TABLE_NAMES, TABLES, buildReport } from './lib/report.js';
import { CSV_CONTENT_TYPE, JSON_CONTENT_TYPE, csvFilename, toCsv } from './lib/export.js';

/** 路径必须位于 /api/ 之下。 */
const DATA_PATH = '/api/usage-insights';

/** 需要的投影键；官方增删其它键不影响本插件。 */
const PROJECTION_KEYS = ['tokenUsage', 'sessionStats', 'title', 'contextPressure'];

const DEFAULT_WINDOW = '7d';
const VALID_WINDOWS = new Set(['24h', '7d', '30d', 'all']);

/**
 * 声明依赖的服务。缺任何一个，本插件保持未激活——
 * 比抛异常拖垮 profile 好，也比半死不活地注册一个永远 500 的路由好。
 */
export const inject = ['sessionQuery', 'sessionProjectionCache', 'connection'];

function normalizeWorkspace(value) {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function workspaceFacet(cwd) {
  return { cwd, label: cwd.split('/').filter(Boolean).pop() ?? cwd };
}

/**
 * 从 Host 服务取数并折叠成报告。
 *
 * 折叠本身交给 `lib/report.js` 的 buildReport —— 与 CLI 用的是同一份实现，
 * 这样「面板显示的数」与「导出的数」不可能算出两个结果。
 * @param {object} ctx Cordis 上下文
 * @param {{pricing?:object, currency?:string, topN?:number, budget?:object}} config
 * @param {string} windowKind
 * @param {boolean} includeSessions 是否携带全量会话明细（导出 sessions 表时必需）
 * @param {object} options
 */
async function collectReport(ctx, config, windowKind, includeSessions, options = {}) {
  const allRecords = await ctx.sessionQuery.listSessions();
  const facetMap = new Map();
  for (const record of allRecords) {
    const cwd = normalizeWorkspace(record?.header?.cwd);
    if (cwd !== undefined && !facetMap.has(cwd)) facetMap.set(cwd, workspaceFacet(cwd));
  }
  const facets = {
    workspaces: [...facetMap.values()].sort((a, b) => (a.cwd < b.cwd ? -1 : a.cwd > b.cwd ? 1 : 0)),
  };

  const workspace = normalizeWorkspace(options.workspace);
  const records = allRecords.filter((record) =>
    workspace === undefined || record?.header?.cwd === workspace,
  );
  const now = Date.now();

  const sessions = [];
  let missingCache = 0;
  let missingCacheInWindow = 0;

  for (const record of records) {
    const header = record?.header;
    if (header === undefined || header === null) continue;
    let snapshot;
    try {
      snapshot = ctx.sessionProjectionCache.cachedSnapshot(header, PROJECTION_KEYS);
    } catch {
      // 单个会话的缓存读失败不应让整份报告失败。
      snapshot = undefined;
    }
    if (snapshot === undefined) {
      missingCache += 1;
      if (isCreatedAtInWindow(header.createdAt, { kind: windowKind, now })) {
        missingCacheInWindow += 1;
      }
    }
    sessions.push({
      header,
      values: snapshot?.values ?? {},
      live: record.live === true,
      asOfSeq: snapshot?.asOfSeq,
    });
  }

  let eventAnalysis;
  if (options.analysis === 'events') {
    const index = options.eventIndex ?? new UsageEventIndex();
    for (const record of records) {
      const header = record?.header;
      if (header === undefined || header === null) {
        index.recordUnreadable();
        continue;
      }
      try {
        const log = await ctx.sessionQuery.readSession(header.id);
        index.applySession({ session: log?.session ?? header, events: log?.events ?? [] });
      } catch {
        index.recordUnreadable();
      }
    }
    eventAnalysis = index.getAnalysis({
      window: windowKind,
      model: options.model,
      workspace,
      since: options.since,
      until: options.until,
      pricing: config.pricing,
      currency: config.currency,
      budget: config.budget,
    });
  }

  const report = buildReport(sessions.map(normalizeSession), {
    window: windowKind,
    now,
    pricing: config.pricing,
    currency: config.currency,
    topN: config.topN,
    // 让面板能如实说明「有多少会话没有缓存数据」。
    withoutCacheRecord: missingCache,
    withoutCacheRecordInWindow: missingCacheInWindow,
    includeSessions,
    eventAnalysis,
  });
  return { report, facets };
}

function textResponse(body, status, contentType, extraHeaders = {}) {
  return new Response(body, {
    status,
    headers: {
      'content-type': contentType,
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function jsonResponse(body, status = 200) {
  return textResponse(JSON.stringify(body), status, JSON_CONTENT_TYPE);
}

/** 400：参数非法时给出的可读原因，而不是静默回退到默认值。 */
function badRequest(message) {
  return jsonResponse({ ok: false, message }, 400);
}

function optionalTime(value) {
  if (value === null) return undefined;
  if (value.trim().length === 0) return Number.NaN;
  const numeric = Number(value);
  if (Number.isFinite(numeric)) return numeric;
  return Date.parse(value);
}

/**
 * @param {object} ctx
 * @param {{window?:string, currency?:string, topN?:number, pricing?:object, analysis?:string, budget?:object, workspace?:string, model?:string}} config
 */
export function apply(ctx, config = {}) {
  const settings = {
    window: VALID_WINDOWS.has(config.window) ? config.window : DEFAULT_WINDOW,
    currency: config.currency,
    topN: config.topN,
    pricing: config.pricing,
    analysis: config.analysis ?? 'projection',
    budget: config.budget,
    workspace: config.workspace,
    model: config.model,
  };
  const eventIndex = new UsageEventIndex();

  // connection.fetch.register 内部已用 owner.effect 管理生命周期
  // （官方 session-log-export 同样直接调用），因此不再包一层 ctx.effect。
  ctx.connection.fetch.register({
    path: DATA_PATH,
    methods: ['GET', 'HEAD'],
    requestBody: 'buffered',
    fetch: async (request) => {
      const params = new URL(request.url).searchParams;

      const requestedWindow = params.get('window');
      const windowKind =
        requestedWindow !== null && VALID_WINDOWS.has(requestedWindow) ? requestedWindow : settings.window;

      const format = params.get('format') ?? 'json';
      const table = params.get('table') ?? 'summary';
      const analysis = params.get('analysis') ?? settings.analysis;

      let response;
      try {
        if (format !== 'json' && format !== 'csv') {
          // 不静默回退：写错格式却拿到一个 JSON，比直接报错更难排查。
          return badRequest(`未知的 format "${format}"；可用：json, csv`);
        }
        if (format === 'csv' && !Object.hasOwn(TABLES, table)) {
          return badRequest(`未知的 table "${table}"；可用：${TABLE_NAMES.join(', ')}`);
        }
        if (analysis !== 'projection' && analysis !== 'events') {
          return badRequest(`未知的 analysis "${analysis}"；可用：projection, events`);
        }
        if (format === 'csv' && ['models', 'event-daily'].includes(table) && analysis !== 'events') {
          return badRequest(`table "${table}" 只在 analysis=events 时可用`);
        }
        if (analysis !== 'events' && ['model', 'since', 'until'].some((key) => params.has(key))) {
          return badRequest('model、since、until 只在 analysis=events 时可用');
        }
        const since = optionalTime(params.get('since'));
        const until = optionalTime(params.get('until'));
        if (Number.isNaN(since) || Number.isNaN(until)) {
          return badRequest('since/until 必须是毫秒时间戳或 ISO 日期');
        }
        if (since !== undefined && until !== undefined && since > until) {
          return badRequest('since 不能晚于 until');
        }

        const includeSessions = format === 'csv' && table === 'sessions';
        const workspace = normalizeWorkspace(params.get('workspace') ?? settings.workspace);
        const { report, facets } = await collectReport(ctx, settings, windowKind, includeSessions, {
          analysis,
          workspace,
          model: params.get('model') ?? settings.model,
          since,
          until,
          eventIndex,
        });

        if (format === 'csv') {
          response = textResponse(toCsv(report, table), 200, CSV_CONTENT_TYPE, {
            'content-disposition': `attachment; filename="${csvFilename(report, table)}"`,
          });
        } else {
          response = jsonResponse({
            ok: true,
            window: windowKind,
            workspace: workspace ?? null,
            facets,
            generatedAt: report.generatedAt,
            report,
          });
        }
      } catch (error) {
        ctx.logger?.warn?.('usage-insights: 汇总失败', error);
        response = jsonResponse(
          { ok: false, message: `汇总失败：${error?.message ?? String(error)}` },
          500,
        );
      }

      if (request.method === 'GET') return response;
      // HEAD 不允许带响应体。
      await response.body?.cancel();
      return new Response(null, { status: response.status, headers: response.headers });
    },
  });

  ctx.logger?.info?.(`usage-insights: 数据路由已注册于 ${DATA_PATH}`);
}
