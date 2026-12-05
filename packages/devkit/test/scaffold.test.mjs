import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { scaffold } from '../lib/scaffold.mjs';

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-scaffold-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

const TEMPLATE_FILES = [
  'client.js',
  'cordis.patch.yml',
  'icon.svg',
  'index.js',
  'locale/en.json',
  'locale/zh.json',
  'package.json',
  'test/panel.test.mjs',
].sort();

test('目标根为符号链接时拒绝生成', (t) => {
  const root = workspace(t);
  const outside = path.join(root, 'outside');
  const target = path.join(root, 'target');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, target, 'dir');

  assert.throws(() => scaffold({ dir: target, name: '@local/demo-panel' }), /符号链接/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('--force 拒绝中间目录链接且不覆盖任何文件', (t) => {
  const root = workspace(t);
  const target = path.join(root, 'target');
  const outside = path.join(root, 'outside', 'locale');
  write(path.join(target, 'package.json'), 'target sentinel');
  write(path.join(outside, 'en.json'), 'outside sentinel');
  fs.mkdirSync(target, { recursive: true });
  fs.symlinkSync(outside, path.join(target, 'locale'), 'dir');

  assert.throws(
    () => scaffold({ dir: target, name: '@local/demo-panel', force: true }),
    /符号链接/,
  );
  assert.equal(fs.readFileSync(path.join(target, 'package.json'), 'utf8'), 'target sentinel');
  assert.equal(fs.readFileSync(path.join(outside, 'en.json'), 'utf8'), 'outside sentinel');
  assert.equal(fs.existsSync(path.join(target, 'client.js')), false);
  assert.equal(fs.existsSync(path.join(target, 'index.js')), false);
});

test('--force 拒绝最终文件链接并保留两侧内容', (t) => {
  const root = workspace(t);
  const target = path.join(root, 'target');
  const outside = path.join(root, 'outside', 'client.js');
  write(path.join(target, 'package.json'), 'target sentinel');
  write(outside, 'outside sentinel');
  fs.mkdirSync(target, { recursive: true });
  fs.symlinkSync(outside, path.join(target, 'client.js'), 'file');

  assert.throws(
    () => scaffold({ dir: target, name: '@local/demo-panel', force: true }),
    /符号链接/,
  );
  assert.equal(fs.readFileSync(path.join(target, 'package.json'), 'utf8'), 'target sentinel');
  assert.equal(fs.readFileSync(outside, 'utf8'), 'outside sentinel');
});

test('--force 拒绝目录形态的文件目标且不产生部分生成', (t) => {
  const root = workspace(t);
  const target = path.join(root, 'target');
  write(path.join(target, 'package.json'), 'target sentinel');
  fs.mkdirSync(path.join(target, 'locale', 'en.json'), { recursive: true });

  assert.throws(
    () => scaffold({ dir: target, name: '@local/demo-panel', force: true }),
    /输出目标不是普通文件/,
  );
  assert.equal(fs.readFileSync(path.join(target, 'package.json'), 'utf8'), 'target sentinel');
  assert.equal(fs.existsSync(path.join(target, 'client.js')), false);
  assert.equal(fs.existsSync(path.join(target, 'index.js')), false);
});

test('普通空目录生成与合法 --force 覆盖成功', (t) => {
  const root = workspace(t);
  const target = path.join(root, 'target');
  const generated = scaffold({ dir: target, name: '@local/demo-panel', title: 'Demo' });
  assert.equal(generated.target, path.resolve(target));
  assert.deepEqual(generated.written, TEMPLATE_FILES);
  const manifest = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  assert.equal(manifest.name, '@local/demo-panel');
  assert.equal(manifest.meta.title, 'Demo');

  fs.writeFileSync(path.join(target, 'client.js'), 'custom sentinel');
  const overwritten = scaffold({ dir: target, name: '@local/demo-panel', title: 'Updated', force: true });
  assert.deepEqual(overwritten.written, TEMPLATE_FILES);
  assert.notEqual(fs.readFileSync(path.join(target, 'client.js'), 'utf8'), 'custom sentinel');
  const updated = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
  assert.equal(updated.meta.title, 'Updated');
});
