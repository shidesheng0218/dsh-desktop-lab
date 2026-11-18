import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT = path.join(HERE, 'report-real.mjs');

test('CLI 按 UTF-8 实际字节数报告 CSV 文件大小', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-report-real-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cache = path.join(home, 'storages', 'session_projcache', 'sessions');
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(
    path.join(cache, 'session-1.json'),
    JSON.stringify({
      version: 1,
      record: {
        identity: { id: 'session-1', formatVersion: 4, createdAt: 1_700_000_000_000, cwd: '/工作区/项目', isSeeded: false },
        rows: {
          title: { ver: 1, seq: 1, val: '中文会话' },
          tokenUsage: {
            ver: 1,
            seq: 1,
            val: { totals: { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } },
          },
        },
      },
    }),
  );

  const out = path.join(home, 'usage.csv');
  const result = spawnSync(
    process.execPath,
    [SCRIPT, '--format', 'csv', '--table', 'sessions', '--out', out],
    { env: { ...process.env, DSH_HOME: home }, encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr);
  const bytes = fs.statSync(out).size;
  assert.ok(result.stderr.includes(`（${bytes} 字节，表 sessions）`), result.stderr);
});


function writeCache(home, id, createdAt, cwd) {
  const cache = path.join(home, 'storages', 'session_projcache', 'sessions');
  fs.mkdirSync(cache, { recursive: true });
  fs.writeFileSync(
    path.join(cache, `${id}.json`),
    JSON.stringify({
      version: 1,
      record: {
        identity: { id, formatVersion: 4, createdAt, cwd, isSeeded: false },
        rows: {
          title: { ver: 1, seq: 1, val: id },
          tokenUsage: {
            ver: 1,
            seq: 1,
            val: { totals: { uncachedInputTokens: 10, outputTokens: 5, cacheReadTokens: 0, cacheWriteTokens: 0 } },
          },
        },
      },
    }),
  );
}

test('CLI 按 workspace 精确过滤投影会话', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-filter-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  writeCache(home, 'alpha', 1000, '/w/a');
  writeCache(home, 'beta', 2000, '/w/b');

  const result = spawnSync(process.execPath, [SCRIPT, '--format', 'json', '--workspace', '/w/a'], {
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const { report } = JSON.parse(result.stdout);
  assert.equal(report.totals.sessions, 1);
  assert.equal(report.byWorkspace.length, 1);
  assert.equal(report.byWorkspace[0].cwd, '/w/a');
});

test('CLI 按创建时间应用 since 与 until', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-filter-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  writeCache(home, 'old', 1000, '/w/a');
  writeCache(home, 'middle', 2000, '/w/a');
  writeCache(home, 'new', 3000, '/w/a');

  const result = spawnSync(process.execPath, [SCRIPT, '--format', 'json', '--since', '1500', '--until', '2500'], {
    env: { ...process.env, DSH_HOME: home },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  const { report } = JSON.parse(result.stdout);
  assert.equal(report.totals.sessions, 1);
  assert.equal(report.topSessions[0].id, 'middle');
});

test('CLI 明确拒绝投影模式不支持的模型过滤和非法时间范围', (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-filter-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  writeCache(home, 'alpha', 1000, '/w/a');
  const env = { ...process.env, DSH_HOME: home };

  const model = spawnSync(process.execPath, [SCRIPT, '--model', 'model-a'], { env, encoding: 'utf8' });
  assert.equal(model.status, 1);
  assert.match(model.stderr, /analysis=events/);

  const range = spawnSync(process.execPath, [SCRIPT, '--since', '3000', '--until', '2000'], { env, encoding: 'utf8' });
  assert.equal(range.status, 1);
  assert.match(range.stderr, /since 不能晚于 until/);
});
