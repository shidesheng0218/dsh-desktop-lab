import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { assertSafeOutputFile, assertSafeOutputPath, prepareOutputRoot } from '../lib/output-paths.mjs';

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-output-paths-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function assertDanger(run, dangerousPath) {
  assert.throws(run, (error) => {
    assert.ok(
      String(error?.message).includes(dangerousPath),
      `错误消息应包含危险路径 ${dangerousPath}，实际为 ${error?.message}`,
    );
    return true;
  });
}

test('prepareOutputRoot 创建普通缺失目录，普通文件不能作为根', (t) => {
  const root = workspace(t);
  const created = prepareOutputRoot(path.join(root, 'nested', 'out'));
  assert.equal(created, fs.realpathSync(path.join(root, 'nested', 'out')));
  assert.equal(fs.statSync(created).isDirectory(), true);

  const file = path.join(root, 'plain-file');
  fs.writeFileSync(file, 'sentinel');
  assertDanger(() => prepareOutputRoot(file), file);
});

test('prepareOutputRoot 拒绝有效和失效的根符号链接', (t) => {
  const root = workspace(t);
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  const linked = path.join(root, 'linked');
  const broken = path.join(root, 'broken');
  fs.symlinkSync(outside, linked, 'dir');
  fs.symlinkSync(path.join(root, 'missing-target'), broken, 'dir');

  assertDanger(() => prepareOutputRoot(linked), linked);
  assertDanger(() => prepareOutputRoot(broken), broken);
});

test('prepareOutputRoot 允许规范化输出根之前的祖先目录链接', (t) => {
  const root = workspace(t);
  const actual = path.join(root, 'actual');
  const linkedAncestor = path.join(root, 'linked-ancestor');
  fs.mkdirSync(actual);
  fs.symlinkSync(actual, linkedAncestor, 'dir');

  const created = prepareOutputRoot(path.join(linkedAncestor, 'nested', 'out'));
  assert.equal(created, fs.realpathSync(path.join(actual, 'nested', 'out')));
});

test('assertSafeOutputPath 拒绝词法路径逃逸', (t) => {
  const root = prepareOutputRoot(workspace(t));
  const relativeEscape = path.resolve(root, '../outside');
  const absoluteEscape = path.resolve(root, '..', 'absolute-outside');
  assertDanger(() => assertSafeOutputPath(root, '../outside'), relativeEscape);
  assertDanger(() => assertSafeOutputPath(root, absoluteEscape), absoluteEscape);
});

test('assertSafeOutputPath 拒绝根目录自身的符号链接', (t) => {
  const root = workspace(t);
  const outside = path.join(root, 'outside');
  const linked = path.join(root, 'linked');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, linked, 'dir');
  assertDanger(() => assertSafeOutputPath(linked), linked);
});

test('assertSafeOutputPath 拒绝有效和失效的嵌套目录链接', (t) => {
  const base = workspace(t);
  const root = prepareOutputRoot(path.join(base, 'out'));
  const outside = path.join(base, 'outside');
  fs.mkdirSync(outside);
  const linked = path.join(root, 'linked');
  const broken = path.join(root, 'broken');
  fs.symlinkSync(outside, linked, 'dir');
  fs.symlinkSync(path.join(base, 'missing-target'), broken, 'dir');

  assertDanger(() => assertSafeOutputPath(root, 'linked/file.js'), linked);
  assertDanger(() => assertSafeOutputPath(root, 'broken/file.js'), broken);
});

test('assertSafeOutputPath 拒绝最终文件链接但允许普通缺失文件', (t) => {
  const base = workspace(t);
  const root = prepareOutputRoot(path.join(base, 'out'));
  const outside = path.join(base, 'outside.js');
  fs.writeFileSync(outside, 'sentinel');
  const linked = path.join(root, 'client.js');
  fs.symlinkSync(outside, linked, 'file');
  assertDanger(() => assertSafeOutputPath(root, 'client.js'), linked);

  const ordinary = assertSafeOutputPath(root, 'locale/en.json');
  assert.equal(ordinary, path.join(root, 'locale/en.json'));
  assert.equal(fs.existsSync(ordinary), false);
});

test('assertSafeOutputFile 拒绝非目录祖先和非普通文件目标', (t) => {
  const base = workspace(t);
  const root = prepareOutputRoot(path.join(base, 'out'));
  const blocked = path.join(root, 'blocked');
  fs.writeFileSync(blocked, 'not a directory');
  assertDanger(() => assertSafeOutputFile(root, 'blocked/file.js'), blocked);

  const directoryTarget = path.join(root, 'directory.js');
  fs.mkdirSync(directoryTarget);
  assertDanger(() => assertSafeOutputFile(root, 'directory.js'), directoryTarget);

  const regular = path.join(root, 'regular.js');
  fs.writeFileSync(regular, 'ordinary');
  assert.equal(assertSafeOutputFile(root, 'regular.js'), regular);
  assert.equal(assertSafeOutputFile(root, 'nested/missing.js'), path.join(root, 'nested/missing.js'));
});
