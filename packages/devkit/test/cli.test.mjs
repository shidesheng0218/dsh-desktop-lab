import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/dsh-devkit.mjs', import.meta.url));

test('where 从目录安装形态读取发行版本', (t) => {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-cli-'));
  t.after(() => fs.rmSync(app, { recursive: true, force: true }));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ name: 'fixture', version: '9.8.7' }));

  const result = spawnSync(process.execPath, [BIN, 'where', '--app', app, '--json'], {
    encoding: 'utf8',
  });

  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).version, '9.8.7');
});

function makeCompatApp(t, { missingReadSession = false } = {}) {
  const app = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-compat-'));
  t.after(() => fs.rmSync(app, { recursive: true, force: true }));
  fs.writeFileSync(path.join(app, 'package.json'), JSON.stringify({ version: '2.0.0-test' }));
  const files = {
    'dsh-session-query/lib/index.js': `async listSessions() {}\n${missingReadSession ? '' : 'async readSession() {}'}\nasync filterEvents() {}`,
    'dsh-session-projection-cache/lib/index.js': 'function cachedSnapshot() {}',
    'dsh-client-connection/lib/index.js': 'function assertFetchRoute() {}',
    'dsh-client-ui-sidebar/lib/client.js': "const panel = 'sidebar.panellist'; function selectPanel() {}; ctx.slots.inject(); ctx.slots.register();",
  };
  for (const [relative, content] of Object.entries(files)) {
    const file = path.join(app, 'dsh', 'node_modules', '@deepseek-ai', relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  }
  return app;
}

test('compat 检查当前安装所需的 Host 与 Client API', (t) => {
  const app = makeCompatApp(t);
  const result = spawnSync(process.execPath, [BIN, 'compat', '--app', app, '--json'], { encoding: 'utf8' });

  assert.equal(result.status, 0, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.ok, true);
  assert.equal(body.version, '2.0.0-test');
  assert.ok(body.checks.every((check) => check.ok));
});

test('compat 在缺少事件读取 API 时明确失败', (t) => {
  const app = makeCompatApp(t, { missingReadSession: true });
  const result = spawnSync(process.execPath, [BIN, 'compat', '--app', app, '--json'], { encoding: 'utf8' });

  assert.equal(result.status, 1, result.stderr);
  const body = JSON.parse(result.stdout);
  assert.equal(body.ok, false);
  assert.ok(body.checks.some((check) => check.id === 'session-query.readSession' && !check.ok));
});
