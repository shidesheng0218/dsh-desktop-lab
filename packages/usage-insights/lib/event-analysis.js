import { WINDOWS } from './core.js';
import { estimateCost, hasPriceTable, resolveModelPrice } from './pricing.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function localDayKey(ms) {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function emptyTokens() {
  return {
    uncachedInputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    billableInput: 0,
    total: 0,
    cacheHitRate: null,
  };
}

function addUsage(target, usage) {
  target.uncachedInputTokens += usage.inputTokens;
  target.outputTokens += usage.outputTokens;
  target.cacheReadTokens += usage.cacheReadTokens;
  target.cacheWriteTokens += usage.cacheWriteTokens;
  target.billableInput = target.uncachedInputTokens + target.cacheReadTokens + target.cacheWriteTokens;
  target.total = target.billableInput + target.outputTokens;
}

function finalizeTokens(tokens) {
  const cacheable = tokens.cacheReadTokens + tokens.uncachedInputTokens;
  tokens.cacheHitRate = cacheable > 0 ? tokens.cacheReadTokens / cacheable : null;
  return tokens;
}

function normalizeUsage(usage) {
  if (usage === null || typeof usage !== 'object') return null;
  if (!isFiniteNumber(usage.inputTokens) || !isFiniteNumber(usage.outputTokens)) return null;
  return {
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    cacheReadTokens: isFiniteNumber(usage.cacheReadTokens) ? usage.cacheReadTokens : 0,
    cacheWriteTokens: isFiniteNumber(usage.cacheWriteTokens) ? usage.cacheWriteTokens : 0,
  };
}

function usageOf(event) {
  if (event?.type === 'assistant/message' && event.data?.usage !== undefined) {
    return normalizeUsage(event.data.usage);
  }
  if (event?.type !== 'assistant/message' && event?.type !== 'assistant/attempt') return null;
  const stream = event.data?.stream;
  if (!Array.isArray(stream)) return null;
  for (let index = stream.length - 1; index >= 0; index -= 1) {
    if (stream[index]?.type === 'usage') return normalizeUsage(stream[index].usage);
  }
  return null;
}

function attemptKey(turn, step, settledSeq) {
  return JSON.stringify([turn, step, settledSeq ?? null]);
}

function routeOf(event) {
  const config = event?.data?.header?.config;
  if (config === null || typeof config !== 'object') return { provider: null, model: null };
  return {
    provider: typeof config.provider === 'string' && config.provider.length > 0 ? config.provider : null,
    model: typeof config.model === 'string' && config.model.length > 0 ? config.model : null,
  };
}

function createState(session) {
  return {
    session: {
      id: String(session.id),
      cwd: typeof session.cwd === 'string' ? session.cwd : null,
    },
    attempts: new Map(),
    route: { provider: null, model: null },
    lastSeq: -1,
    lastActivity: 0,
  };
}

function matchesRoute(attempt, model) {
  return attempt.model === model || `${attempt.provider}/${attempt.model}` === model;
}

function filterAttempts(attempts, { window, now, since, until, model, workspace }) {
  const span = WINDOWS[window];
  const effectiveNow = isFiniteNumber(now) ? now : Date.now();
  const windowSince = span === undefined ? undefined : effectiveNow - span;
  const effectiveSince = isFiniteNumber(since) ? since : (isFiniteNumber(until) ? undefined : windowSince);
  return attempts.filter((attempt) => {
    if (effectiveSince !== undefined && attempt.time < effectiveSince) return false;
    if (isFiniteNumber(until) && attempt.time > until) return false;
    if (typeof model === 'string' && model.length > 0 && !matchesRoute(attempt, model)) return false;
    if (typeof workspace === 'string' && workspace.length > 0 && attempt.workspace !== workspace) return false;
    return true;
  });
}

function costFor(attempts, pricing, currency) {
  if (!hasPriceTable(pricing)) {
    return {
      available: false,
      complete: false,
      currency,
      amount: 0,
      reason: 'no-price-table',
      unpricedModels: [],
    };
  }

  let amount = 0;
  const unpricedModels = new Set();
  for (const attempt of attempts) {
    const price = resolveModelPrice(pricing, attempt);
    if (price === null) {
      unpricedModels.add(attempt.model ?? '(unknown)');
      continue;
    }
    amount += estimateCost({
      uncachedInputTokens: attempt.usageForCost.inputTokens,
      outputTokens: attempt.usageForCost.outputTokens,
      cacheReadTokens: attempt.usageForCost.cacheReadTokens,
      cacheWriteTokens: attempt.usageForCost.cacheWriteTokens,
    }, price);
  }
  return {
    available: true,
    complete: unpricedModels.size === 0,
    currency,
    amount,
    basis: 'model-rates',
    unpricedModels: [...unpricedModels].sort(),
  };
}

function periodStart(period, now) {
  const date = new Date(now);
  if (period === 'day') return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  if (period === 'week') {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() - 6 * DAY_MS;
  }
  if (period === 'month') return new Date(date.getFullYear(), date.getMonth(), 1).getTime();
  return undefined;
}

function evaluateBudget(attempts, options, pricing, currency) {
  const config = options.budget;
  if (config === null || typeof config !== 'object' || !isFiniteNumber(config.amount) || config.amount <= 0) {
    return { available: false, reason: 'not-configured' };
  }
  const period = config.period ?? 'day';
  const now = isFiniteNumber(options.now) ? options.now : Date.now();
  const start = periodStart(period, now);
  if (start === undefined) return { available: false, reason: 'invalid-period' };

  const periodAttempts = filterAttempts(attempts, {
    model: options.model,
    workspace: options.workspace,
    now,
    since: start,
    until: now,
  });
  const cost = costFor(periodAttempts, pricing, currency);
  if (!cost.available) return { available: false, reason: 'no-price-table' };
  if (!cost.complete) return { available: false, reason: 'unpriced-models' };

  const threshold = isFiniteNumber(config.warningThreshold) && config.warningThreshold >= 0 && config.warningThreshold <= 1
    ? config.warningThreshold
    : 0.8;
  const ratio = cost.amount / config.amount;
  return {
    available: true,
    period,
    limit: config.amount,
    amount: cost.amount,
    currency,
    ratio,
    warning: ratio >= threshold,
    exceeded: ratio >= 1,
  };
}

function buildAnalysis(attempts, options, coverage, lastActivity, budgetAttempts) {
  const totals = {
    sessions: new Set(attempts.map((attempt) => attempt.sessionId)).size,
    attempts: attempts.length,
    tokens: emptyTokens(),
    lastActivity,
  };
  const days = new Map();
  const models = new Map();

  for (const attempt of attempts) {
    addUsage(totals.tokens, attempt.usageForCost);
    const dayKey = localDayKey(attempt.time);
    if (!days.has(dayKey)) days.set(dayKey, { day: dayKey, attempts: 0, tokens: emptyTokens(), usageForCost: [] });
    const day = days.get(dayKey);
    day.attempts += 1;
    day.usageForCost.push(attempt);
    addUsage(day.tokens, attempt.usageForCost);

    const modelKey = `${attempt.provider}/${attempt.model}`;
    if (!models.has(modelKey)) {
      models.set(modelKey, {
        provider: attempt.provider,
        model: attempt.model,
        attempts: 0,
        tokens: emptyTokens(),
        usageForCost: [],
      });
    }
    const model = models.get(modelKey);
    model.attempts += 1;
    model.usageForCost.push(attempt);
    addUsage(model.tokens, attempt.usageForCost);
  }

  finalizeTokens(totals.tokens);
  const currency = typeof options.currency === 'string' && options.currency.length > 0 ? options.currency : 'USD';
  const byDay = [...days.values()]
    .sort((a, b) => (a.day < b.day ? -1 : 1))
    .slice(-30)
    .map((day) => {
      const tokens = finalizeTokens(day.tokens);
      return {
        day: day.day,
        attempts: day.attempts,
        tokens,
        cost: costFor(day.usageForCost, options.pricing, currency),
      };
    });
  const byModel = [...models.values()]
    .map((model) => {
      const tokens = finalizeTokens(model.tokens);
      return {
        provider: model.provider,
        model: model.model,
        attempts: model.attempts,
        tokens,
        cost: costFor(model.usageForCost, options.pricing, currency),
      };
    })
    .sort((a, b) => b.tokens.total - a.tokens.total);

  return {
    totals,
    byDay,
    byModel,
    cost: costFor(attempts, options.pricing, currency),
    budget: evaluateBudget(budgetAttempts, options, options.pricing, currency),
    coverage: {
      ...coverage,
      incrementalFold: true,
      rawEventsRetained: false,
    },
  };
}

export class UsageEventIndex {
  constructor() {
    this.sessions = new Map();
    this.counters = {
      readSessions: 0,
      indexedSessions: 0,
      unreadableSessions: 0,
      fullLogReads: 0,
    };
  }

  applySession({ session, events }) {
    const id = String(session?.id ?? '');
    if (id.length === 0) throw new Error('session.id is required');
    this.counters.readSessions += 1;
    this.counters.indexedSessions += 1;
    this.counters.fullLogReads += 1;

    let state = this.sessions.get(id);
    const incoming = (Array.isArray(events) ? events : [])
      .filter((event) => Number.isSafeInteger(event?.seq))
      .sort((a, b) => a.seq - b.seq);
    const newestSeq = incoming.at(-1)?.seq ?? -1;
    if (state === undefined || (incoming.length > 0 && newestSeq < state.lastSeq)) {
      state = createState(session);
      this.sessions.set(id, state);
    }

    for (const event of incoming) {
      if (event.seq <= state.lastSeq) continue;
      state.lastSeq = event.seq;
      if (isFiniteNumber(event.time)) state.lastActivity = Math.max(state.lastActivity, event.time);

      if (event.type === 'request/header') {
        state.route = routeOf(event);
        continue;
      }
      if (event.type === 'llm/retry-started') {
        const turn = event.data?.turn;
        const step = event.data?.step;
        const previous = state.attempts.get(attemptKey(turn, step));
        if (previous !== undefined) {
          state.attempts.delete(attemptKey(turn, step));
          state.attempts.set(attemptKey(turn, step, previous.seq), { ...previous, settledSeq: previous.seq });
        }
        continue;
      }
      const sample = usageOf(event);
      if (sample === null) continue;
      const key = attemptKey(event.data?.turn, event.data?.step);
      state.attempts.set(key, {
        sessionId: id,
        workspace: state.session.cwd,
        turn: event.data.turn,
        step: event.data.step,
        seq: event.seq,
        time: isFiniteNumber(event.time) ? event.time : 0,
        provider: state.route.provider,
        model: state.route.model,
        usageForCost: sample,
        settledSeq: null,
      });
    }
  }

  recordUnreadable() {
    this.counters.readSessions += 1;
    this.counters.unreadableSessions += 1;
    this.counters.fullLogReads += 1;
  }

  getAnalysis(options = {}) {
    const attempts = [...this.sessions.values()].flatMap((state) => [...state.attempts.values()]);
    const filtered = filterAttempts(attempts, options);
    const lastActivity = Math.max(0, ...[...this.sessions.values()].map((state) => state.lastActivity));
    return buildAnalysis(filtered, options, this.counters, lastActivity, attempts);
  }

  toJSON() {
    return {
      sessions: [...this.sessions.values()].map((state) => ({
        session: state.session,
        attempts: [...state.attempts.values()],
        route: state.route,
        lastSeq: state.lastSeq,
        lastActivity: state.lastActivity,
      })),
      counters: this.counters,
    };
  }

  static fromJSON(snapshot) {
    if (snapshot === null || typeof snapshot !== 'object' || !Array.isArray(snapshot.sessions)) {
      throw new Error('invalid usage event index snapshot');
    }
    const index = new UsageEventIndex();
    index.counters = { ...index.counters, ...snapshot.counters };
    for (const saved of snapshot.sessions) {
      index.sessions.set(saved.session.id, {
        session: saved.session,
        attempts: new Map(saved.attempts.map((attempt) => [attemptKey(attempt.turn, attempt.step, attempt.settledSeq), attempt])),
        route: saved.route,
        lastSeq: saved.lastSeq,
        lastActivity: saved.lastActivity,
      });
    }
    return index;
  }
}
