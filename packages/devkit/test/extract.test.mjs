import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { extractDocs, extractSource, searchDocs } from '../lib/extract.mjs';

function workspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'devkit-extract-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return {
    root,
    app: path.join(root, 'app'),
    out: path.join(root, 'out'),
    packageRoot: path.join(root, 'app', 'dsh', 'node_modules', '@deepseek-ai'),
  };
}

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

test('docs 默认刷新变化内容并移除当前包内过期 README', (t) => {
  const { app, out, packageRoot } = workspace(t);
  const pkg = path.join(packageRoot, 'alpha');
  write(path.join(pkg, 'README.md'), '# alpha v1\n');
  write(path.join(pkg, 'README.zh.md'), '# 中文\n');
  extractDocs({ app, out });

  write(path.join(pkg, 'README.md'), '# alpha v2\n');
  fs.rmSync(path.join(pkg, 'README.zh.md'));
  extractDocs({ app, out });

  assert.equal(fs.readFileSync(path.join(out, 'alpha', 'README.md'), 'utf8'), '# alpha v2\n');
  assert.equal(fs.existsSync(path.join(out, 'alpha', 'README.zh.md')), false);
});

test('docs 搜索只遍历当前 INDEX 中的包，不返回已删除包的旧缓存', (t) => {
  const { app, out, packageRoot } = workspace(t);
  write(path.join(packageRoot, 'alpha', 'README.md'), '# alpha\n');
  write(path.join(packageRoot, 'beta', 'README.md'), '# unique needle\n');
  extractDocs({ app, out });
  assert.equal(searchDocs({ out, term: 'unique needle' }).length, 1);

  fs.rmSync(path.join(packageRoot, 'beta'), { recursive: true });
  extractDocs({ app, out });
  assert.deepEqual(searchDocs({ out, term: 'unique needle' }), []);
});

test('source 默认刷新变化内容并清理解包范围内过期源码', (t) => {
  const { app, out, packageRoot } = workspace(t);
  const pkg = path.join(packageRoot, 'alpha');
  write(path.join(pkg, 'package.json'), JSON.stringify({ name: '@deepseek-ai/alpha', version: '1.0.0' }));
  write(path.join(pkg, 'lib', 'index.js'), 'export const version = 1;\n');
  write(path.join(pkg, 'lib', 'old.js'), 'export const old = true;\n');
  extractSource({ app, out, packages: ['alpha'] });

  write(path.join(pkg, 'lib', 'index.js'), 'export const version = 2;\n');
  fs.rmSync(path.join(pkg, 'lib', 'old.js'));
  write(path.join(out, 'alpha', 'lib', 'keep.txt'), 'not generated\n');
  write(path.join(out, 'alpha', 'README.md'), 'docs must survive source extraction\n');
  extractSource({ app, out, packages: ['alpha'] });

  assert.equal(fs.readFileSync(path.join(out, 'alpha', 'lib', 'index.js'), 'utf8'), 'export const version = 2;\n');
  assert.equal(fs.existsSync(path.join(out, 'alpha', 'lib', 'old.js')), false);
  assert.equal(fs.existsSync(path.join(out, 'alpha', 'lib', 'keep.txt')), true);
  assert.equal(fs.existsSync(path.join(out, 'alpha', 'README.md')), true);
});

test('docs 拒绝包目录链接且不清理链接另一侧文件', (t) => {
  const { root, app, out, packageRoot } = workspace(t);
  write(path.join(packageRoot, 'alpha', 'README.md'), '# new alpha\n');
  const outside = path.join(root, 'outside', 'alpha');
  write(path.join(outside, 'README.md'), '# outside old\n');
  write(path.join(outside, 'sentinel.txt'), 'do not touch');
  fs.mkdirSync(out, { recursive: true });
  fs.symlinkSync(outside, path.join(out, 'alpha'), 'dir');

  assert.throws(() => extractDocs({ app, out }), /输出路径包含符号链接/);
  assert.equal(fs.readFileSync(path.join(outside, 'README.md'), 'utf8'), '# outside old\n');
  assert.equal(fs.readFileSync(path.join(outside, 'sentinel.txt'), 'utf8'), 'do not touch');
  assert.equal(fs.existsSync(path.join(out, 'INDEX.txt')), false);
});

test('source 拒绝 lib 目录链接且不产生第一个包的部分更新', (t) => {
  const { root, app, out, packageRoot } = workspace(t);
  write(path.join(packageRoot, 'alpha', 'package.json'), '{"name":"@deepseek-ai/alpha"}');
  write(path.join(packageRoot, 'alpha', 'lib', 'index.js'), 'export const version = 2;\n');
  write(path.join(packageRoot, 'beta', 'package.json'), '{"name":"@deepseek-ai/beta"}');
  write(path.join(packageRoot, 'beta', 'lib', 'index.js'), 'export const beta = 2;\n');

  write(path.join(out, 'alpha', 'lib', 'index.js'), 'export const version = 1;\n');
  write(path.join(out, 'alpha', 'lib', 'stale.js'), 'export const stale = true;\n');
  const outsideLib = path.join(root, 'outside', 'beta', 'lib');
  write(path.join(outsideLib, 'old.js'), 'export const old = true;\n');
  write(path.join(outsideLib, 'sentinel.txt'), 'do not touch');
  fs.mkdirSync(path.join(out, 'beta'), { recursive: true });
  fs.symlinkSync(outsideLib, path.join(out, 'beta', 'lib'), 'dir');

  assert.throws(() => extractSource({ app, out, packages: ['alpha', 'beta'] }), /输出路径包含符号链接/);
  assert.equal(fs.readFileSync(path.join(outsideLib, 'old.js'), 'utf8'), 'export const old = true;\n');
  assert.equal(fs.readFileSync(path.join(outsideLib, 'sentinel.txt'), 'utf8'), 'do not touch');
  assert.equal(fs.readFileSync(path.join(out, 'alpha', 'lib', 'index.js'), 'utf8'), 'export const version = 1;\n');
  assert.equal(fs.readFileSync(path.join(out, 'alpha', 'lib', 'stale.js'), 'utf8'), 'export const stale = true;\n');
});

test('docs 公开入口拒绝输出根符号链接', (t) => {
  const { root, app, out, packageRoot } = workspace(t);
  write(path.join(packageRoot, 'alpha', 'README.md'), '# alpha\n');
  const outside = path.join(root, 'outside');
  fs.mkdirSync(outside);
  fs.symlinkSync(outside, out, 'dir');

  assert.throws(() => extractDocs({ app, out }), /输出路径包含符号链接/);
  assert.deepEqual(fs.readdirSync(outside), []);
});

test('source 公开入口明确拒绝失效输出根链接', (t) => {
  const { app, out, packageRoot } = workspace(t);
  write(path.join(packageRoot, 'alpha', 'package.json'), '{"name":"@deepseek-ai/alpha"}');
  fs.symlinkSync(path.join(path.dirname(out), 'missing-target'), out, 'dir');

  assert.throws(() => extractSource({ app, out, packages: ['alpha'] }), /输出路径包含符号链接/);
});

test('docs 在 INDEX 为目录时不产生任何清理或写入', (t) => {
  const { app, out, packageRoot } = workspace(t);
  write(path.join(packageRoot, 'alpha', 'README.md'), '# new alpha\n');
  write(path.join(out, 'alpha', 'README.zh.md'), '# stale\n');
  fs.mkdirSync(path.join(out, 'INDEX.txt'), { recursive: true });

  assert.throws(() => extractDocs({ app, out }), /输出目标不是普通文件/);
  assert.equal(fs.readFileSync(path.join(out, 'alpha', 'README.zh.md'), 'utf8'), '# stale\n');
  assert.equal(fs.existsSync(path.join(out, 'alpha', 'README.md')), false);
});

test('source 在最终写入目标为目录时不更新前面的包', (t) => {
  const { app, out, packageRoot } = workspace(t);
  write(path.join(packageRoot, 'alpha', 'package.json'), '{"name":"@deepseek-ai/alpha"}');
  write(path.join(packageRoot, 'alpha', 'lib', 'index.js'), 'export const alpha = 2;\n');
  write(path.join(packageRoot, 'beta', 'package.json'), '{"name":"@deepseek-ai/beta"}');
  write(path.join(out, 'alpha', 'lib', 'index.js'), 'export const alpha = 1;\n');
  write(path.join(out, 'alpha', 'lib', 'stale.js'), 'export const stale = true;\n');
  fs.mkdirSync(path.join(out, 'beta', 'package.json'), { recursive: true });

  assert.throws(
    () => extractSource({ app, out, packages: ['alpha', 'beta'] }),
    /输出目标不是普通文件/,
  );
  assert.equal(fs.readFileSync(path.join(out, 'alpha', 'lib', 'index.js'), 'utf8'), 'export const alpha = 1;\n');
  assert.equal(fs.readFileSync(path.join(out, 'alpha', 'lib', 'stale.js'), 'utf8'), 'export const stale = true;\n');
});
