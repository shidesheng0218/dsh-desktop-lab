import assert from 'node:assert/strict';
import test from 'node:test';
import { UsageEventIndex } from '../lib/event-analysis.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = new Date(2026, 0, 31, 12).getTime();

function at(day, hour = 12) {
  return new Date(2026, 0, day, hour).getTime();
}

function header(seq, time, model = 'model-a', provider = 'provider-a') {
  return {
    seq,
    time,
    type: 'request/header',
    data: { header: { config: { provider, model } } },
  };
}

function usage(seq, time, turn, step, inputTokens, outputTokens, { attempt = false } = {}) {
  const data = {
    turn,
    step,
    usage: { inputTokens, outputTokens, cacheReadTokens: 0, cacheWriteTokens: 0 },
  };
  return attempt
    ? { seq, time, type: 'assistant/attempt', data: { ...data, stream: [{ type: 'usage', usage: data.usage }] } }
    : { seq, time, type: 'assistant/message', data };
}

function retry(seq, time, turn, step) {
  return { seq, time, type: 'llm/retry-started', data: { turn, step } };
}

function session(id = 's1', cwd = '/w/a') {
  return { id, cwd, createdAt: at(1) };
}

test('同一 attempt 的最终样本替换流式样本，重试前样本结清后与新样本累加', () => {
  const index = new UsageEventIndex();
  const first = [header(0, at(1)), usage(1, at(1), 1, 1, 100, 50), usage(2, at(1, 13), 1, 1, 200, 80, { attempt: true })];
  index.applySession({ session: session(), events: first });
  index.applySession({
    session: session(),
    events: [
      ...first,
      usage(3, at(2), 2, 1, 10, 5),
      retry(4, at(2, 13), 2, 1),
      usage(5, at(2, 14), 2, 1, 20, 10),
    ],
  });

  const analysis = index.getAnalysis({ now: NOW });
  assert.equal(analysis.totals.attempts, 3);
  assert.equal(analysis.totals.tokens.uncachedInputTokens, 230);
  assert.equal(analysis.totals.tokens.outputTokens, 95);
  assert.equal(analysis.totals.tokens.total, 325);
  assert.equal(analysis.byModel[0].attempts, 3);

  const restored = UsageEventIndex.fromJSON(JSON.parse(JSON.stringify(index.toJSON())));
  assert.equal(restored.getAnalysis({ now: NOW }).totals.attempts, 3);
});

test('按模型计价并明确报告未配置价格的模型', () => {
  const index = new UsageEventIndex();
  index.applySession({
    session: session(),
    events: [
      header(0, at(1), 'model-a'),
      usage(1, at(1), 1, 1, 100, 50),
      header(2, at(2), 'model-b'),
      usage(3, at(2), 2, 1, 100, 50),
    ],
  });

  const pricing = {
    models: {
      'model-a': { input: 1, output: 2 },
      'model-b': { input: 3, output: 4 },
    },
  };
  const complete = index.getAnalysis({ pricing, now: NOW });
  assert.equal(complete.byModel[0].cost.amount, 0.0002);
  assert.equal(complete.byModel[1].cost.amount, 0.0005);
  assert.equal(complete.cost.amount, 0.0007);
  assert.equal(complete.cost.complete, true);

  const incomplete = index.getAnalysis({
    pricing: { models: { 'model-a': { input: 1, output: 2 } } },
    budget: { amount: 1, period: 'day' },
    now: at(2),
  });
  assert.equal(incomplete.cost.complete, false);
  assert.deepEqual(incomplete.cost.unpricedModels, ['model-b']);
  assert.equal(incomplete.cost.amount, 0.0002);
  assert.equal(incomplete.budget.available, false);
  assert.equal(incomplete.budget.reason, 'unpriced-models');
});

test('事件时间、最后活动时间和各项过滤使用真实事件而不是创建日', () => {
  const index = new UsageEventIndex();
  index.applySession({
    session: session('s1', '/w/a'),
    events: [
      header(0, at(1), 'model-a'),
      usage(1, at(1), 1, 1, 100, 50),
      header(2, at(10), 'model-b'),
      usage(3, at(10), 2, 1, 100, 50),
      { seq: 4, time: at(11), type: 'step/end', data: { turn: 2, step: 1 } },
    ],
  });
  index.applySession({
    session: session('s2', '/w/b'),
    events: [header(0, at(10), 'model-b'), usage(1, at(10), 1, 1, 100, 50)],
  });

  const all = index.getAnalysis({ now: NOW });
  assert.equal(all.totals.lastActivity, at(11));
  assert.deepEqual(all.byDay.map((day) => day.day), ['2026-01-01', '2026-01-10']);
  assert.equal(index.getAnalysis({ window: '24h', now: at(10) }).totals.attempts, 2);
  assert.equal(index.getAnalysis({ since: at(5), now: NOW }).totals.attempts, 2);
  assert.equal(index.getAnalysis({ until: at(5), now: NOW }).totals.attempts, 1);
  assert.equal(index.getAnalysis({ model: 'model-a', now: NOW }).totals.attempts, 1);
  assert.equal(index.getAnalysis({ workspace: '/w/b', now: NOW }).totals.attempts, 1);
});

test('快照只保留游标和用量状态，恢复后重复日志不会重复计数', () => {
  const index = new UsageEventIndex();
  const events = [header(0, at(1)), usage(1, at(1), 1, 1, 100, 50)];
  index.applySession({ session: session(), events });

  const snapshot = JSON.stringify(index.toJSON());
  assert.doesNotMatch(snapshot, /assistant\/message|request\/header|stream/);
  const restored = UsageEventIndex.fromJSON(JSON.parse(snapshot));
  restored.applySession({ session: session(), events });
  restored.applySession({ session: session(), events: [...events, usage(2, at(2), 2, 1, 20, 10)] });
  restored.recordUnreadable();

  const analysis = restored.getAnalysis({ now: NOW });
  assert.equal(analysis.totals.attempts, 2);
  assert.equal(analysis.coverage.unreadableSessions, 1);
  assert.equal(analysis.coverage.fullLogReads, 4);
});

test('预算按独立周期计算并区分 80% 提醒与 100% 超额', () => {
  const index = new UsageEventIndex();
  index.applySession({
    session: session(),
    events: [
      header(0, at(1)),
      usage(1, at(1), 1, 1, 100, 50),
      usage(2, at(30), 2, 1, 100, 50),
      usage(3, at(31), 3, 1, 100, 50),
    ],
  });
  const pricing = { default: { input: 1, output: 2 } };

  const daily = index.getAnalysis({
    pricing,
    budget: { amount: 0.00025, period: 'day', warningThreshold: 0.8 },
    now: NOW,
  });
  assert.equal(daily.budget.amount, 0.0002);
  assert.equal(daily.budget.ratio, 0.8);
  assert.equal(daily.budget.warning, true);
  assert.equal(daily.budget.exceeded, false);

  const weekly = index.getAnalysis({
    pricing,
    budget: { amount: 0.0005, period: 'week', warningThreshold: 0.8 },
    now: NOW,
  });
  assert.equal(weekly.budget.amount, 0.0004);
  assert.equal(weekly.budget.ratio, 0.8);

  const monthly = index.getAnalysis({
    pricing,
    budget: { amount: 0.0006, period: 'month', warningThreshold: 0.8 },
    now: NOW,
  });
  assert.ok(Math.abs(monthly.budget.amount - 0.0006) < 1e-12);
  assert.ok(Math.abs(monthly.budget.ratio - 1) < 1e-12);
  assert.equal(monthly.budget.exceeded, true);
});

test('没有价目表时成本和预算都明确不可用', () => {
  const index = new UsageEventIndex();
  index.applySession({ session: session(), events: [header(0, at(1)), usage(1, at(1), 1, 1, 100, 50)] });

  const analysis = index.getAnalysis({ budget: { amount: 1, period: 'day' }, now: NOW });
  assert.equal(analysis.cost.available, false);
  assert.equal(analysis.cost.reason, 'no-price-table');
  assert.equal(analysis.budget.available, false);
  assert.equal(analysis.budget.reason, 'no-price-table');
});


test('重复读取空日志不会清空已有 attempt', () => {
  const index = new UsageEventIndex();
  index.applySession({ session: session(), events: [header(0, at(1)), usage(1, at(1), 1, 1, 100, 50)] });
  index.applySession({ session: session(), events: [] });

  assert.equal(index.getAnalysis({ now: NOW }).totals.attempts, 1);
});

test('预算周期不受报表 24h 时间窗影响', () => {
  const index = new UsageEventIndex();
  index.applySession({
    session: session(),
    events: [
      header(0, at(1)),
      usage(1, at(29), 1, 1, 100, 50),
      usage(2, at(31), 2, 1, 100, 50),
    ],
  });

  const analysis = index.getAnalysis({
    window: '24h',
    pricing: { default: { input: 1, output: 2 } },
    budget: { amount: 0.0004, period: 'week' },
    now: NOW,
  });
  assert.equal(analysis.totals.attempts, 1);
  assert.equal(analysis.budget.amount, 0.0004);
  assert.equal(analysis.budget.exceeded, true);
});


test('单独提供 until 时不套用默认窗口下界', () => {
  const index = new UsageEventIndex();
  index.applySession({
    session: session(),
    events: [
      header(0, at(1)),
      usage(1, at(1), 1, 1, 100, 50),
      usage(2, at(30), 2, 1, 100, 50),
    ],
  });

  const analysis = index.getAnalysis({ window: '7d', until: at(5), now: NOW });
  assert.equal(analysis.totals.attempts, 1);
  assert.equal(analysis.byDay[0].day, '2026-01-01');
});
