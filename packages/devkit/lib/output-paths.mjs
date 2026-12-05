import fs from 'node:fs';
import path from 'node:path';

function lstatIfExists(target) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if (error?.code === 'ENOENT') return undefined;
    throw error;
  }
}

function symlinkError(target) {
  return new Error(`输出路径包含符号链接: ${target}`);
}

function directoryError(target) {
  return new Error(`输出根不是目录: ${target}`);
}

function fileError(target) {
  return new Error(`输出目标不是普通文件: ${target}`);
}

/**
 * 准备规范化输出根。根之前的祖先链接可通过 realpath 解析，根本身不得为链接。
 * @param {string} root
 * @returns {string} 已创建并解析 realpath 的输出根目录
 */
export function prepareOutputRoot(root) {
  const resolved = path.resolve(root);
  const existing = lstatIfExists(resolved);
  if (existing?.isSymbolicLink()) throw symlinkError(resolved);
  if (existing !== undefined) {
    if (!existing.isDirectory()) throw directoryError(resolved);
    return fs.realpathSync(resolved);
  }

  let ancestor = path.dirname(resolved);
  let ancestorStat = lstatIfExists(ancestor);
  while (ancestorStat === undefined) {
    const parent = path.dirname(ancestor);
    if (parent === ancestor) throw directoryError(resolved);
    ancestor = parent;
    ancestorStat = lstatIfExists(ancestor);
  }

  let canonicalAncestor;
  try {
    canonicalAncestor = fs.realpathSync(ancestor);
  } catch {
    throw directoryError(ancestor);
  }
  if (!fs.statSync(canonicalAncestor).isDirectory()) throw directoryError(ancestor);

  let current = canonicalAncestor;
  const missing = path.relative(ancestor, resolved);
  for (const segment of missing.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    const stat = lstatIfExists(current);
    if (stat?.isSymbolicLink()) throw symlinkError(current);
    if (stat === undefined) fs.mkdirSync(current);
    else if (!stat.isDirectory()) throw directoryError(current);
  }
  return fs.realpathSync(current);
}

/**
 * 校验输出根内的目标路径，拒绝根或任何已存在组件为符号链接。
 * @param {string} root 已固定的输出根
 * @param {string} [relative]
 * @returns {string} 绝对目标路径
 */
export function assertSafeOutputPath(root, relative = '') {
  const absoluteRoot = path.resolve(root);
  const rootStat = lstatIfExists(absoluteRoot);
  if (rootStat?.isSymbolicLink()) throw symlinkError(absoluteRoot);
  if (rootStat === undefined || !rootStat.isDirectory()) throw directoryError(absoluteRoot);

  const target = path.resolve(absoluteRoot, relative);
  const within = path.relative(absoluteRoot, target);
  if (within === '..' || within.startsWith(`..${path.sep}`) || path.isAbsolute(within)) {
    throw new Error(`输出路径越界: ${target}`);
  }

  let current = absoluteRoot;
  const segments = within.split(path.sep).filter(Boolean);
  for (const [index, segment] of segments.entries()) {
    current = path.join(current, segment);
    const stat = lstatIfExists(current);
    if (stat?.isSymbolicLink()) throw symlinkError(current);
    if (index < segments.length - 1 && stat !== undefined && !stat.isDirectory()) {
      throw directoryError(current);
    }
  }
  return target;
}

/**
 * 校验一个待写文件：祖先必须是目录，最终目标必须不存在或为普通文件。
 * @param {string} root
 * @param {string} relative
 * @returns {string}
 */
export function assertSafeOutputFile(root, relative) {
  const target = assertSafeOutputPath(root, relative);
  const stat = lstatIfExists(target);
  if (stat !== undefined && !stat.isFile()) throw fileError(target);
  return target;
}
