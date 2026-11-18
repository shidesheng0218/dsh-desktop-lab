import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { openDirectory } from '../lib/asar.mjs';

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-asar-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('目录遍历跳过符号链接但仍读取普通文件', (t) => {
  const root = workspace(t);
  const app = path.join(root, 'app');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(app);
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(app, 'package.json'), '{"version":"1.2.3"}');
  fs.writeFileSync(path.join(outside, 'secret.json'), '{"secret":true}');
  fs.symlinkSync(path.join(outside, 'secret.json'), path.join(app, 'linked.json'), 'file');
  fs.symlinkSync(outside, path.join(app, 'linked-dir'), 'dir');

  let source;
  t.after(() => source?.close());
  assert.doesNotThrow(() => {
    source = openDirectory(app);
  });
  assert.deepEqual(source.list(), ['package.json']);
  assert.equal(source.read('package.json').toString('utf8'), '{"version":"1.2.3"}');
  assert.equal(source.read('linked.json'), null);
  assert.equal(source.read('linked-dir/secret.json'), null);
});

test('目录遍历保留打包形态下的 node_modules 官方包', (t) => {
  const root = workspace(t);
  const packageDir = path.join(root, 'dsh', 'node_modules', '@deepseek-ai', 'fixture');
  fs.mkdirSync(packageDir, { recursive: true });
  fs.writeFileSync(path.join(packageDir, 'package.json'), '{"name":"@deepseek-ai/fixture"}');

  const source = openDirectory(root);
  t.after(() => source.close());
  assert.ok(source.list().includes('dsh/node_modules/@deepseek-ai/fixture/package.json'));
});
