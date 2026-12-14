/**
 * fs-utils 递归复制/删除：替代 fs.cpSync 的同步实现。
 *
 * 背景：Node 24 在 Windows 上对非 ASCII 源路径执行 recursive cpSync 会
 * 直接终止进程（exit 127，无 JS 异常）。这两个 helper 是配方/技能播种与
 * 任务目录跨盘搬移的唯一复制/回滚原语，必须保持「逐项 copyFileSync +
 * 不跟随 symlink」的语义。
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { copyDirRecursiveSync, removeDirRecursiveSync } from './fs-utils';

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'fs-utils-test-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('copyDirRecursiveSync', () => {
  it('嵌套目录与文件内容逐项复制', () => {
    const src = join(dir, 'src');
    const dst = join(dir, 'dst', 'nested');
    mkdirSync(join(src, 'a', 'b'), { recursive: true });
    writeFileSync(join(src, 'root.txt'), 'root');
    writeFileSync(join(src, 'a', 'b', 'deep.txt'), 'deep');

    copyDirRecursiveSync(src, dst);

    expect(readFileSync(join(dst, 'root.txt'), 'utf-8')).toBe('root');
    expect(readFileSync(join(dst, 'a', 'b', 'deep.txt'), 'utf-8')).toBe('deep');
  });

  it('目标已存在时合并写入（不要求空目录）', () => {
    const src = join(dir, 'src');
    const dst = join(dir, 'dst');
    mkdirSync(src, { recursive: true });
    mkdirSync(dst, { recursive: true });
    writeFileSync(join(src, 'new.txt'), 'new');

    copyDirRecursiveSync(src, dst);

    expect(readFileSync(join(dst, 'new.txt'), 'utf-8')).toBe('new');
  });
});

describe('removeDirRecursiveSync', () => {
  it('递归删除整棵树，调用后路径不存在', () => {
    const target = join(dir, 'tree');
    mkdirSync(join(target, 'a', 'b'), { recursive: true });
    writeFileSync(join(target, 'a', 'b', 'f.txt'), 'x');

    removeDirRecursiveSync(target);

    expect(existsSync(target)).toBe(false);
  });

  it('目录已不存在时静默返回', () => {
    expect(() => removeDirRecursiveSync(join(dir, 'missing'))).not.toThrow();
  });
});
