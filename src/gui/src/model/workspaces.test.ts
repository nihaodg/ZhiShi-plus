/**
 * 工作区选择纯函数单测：路径归一化 / 展示名 / 最近列表持久化。
 */

import { describe, expect, it } from 'vitest';

import {
  isSameWorkspace,
  loadRecentWorkspaces,
  MAX_RECENT_WORKSPACES,
  normalizeWorkspaceForCompare,
  RECENT_WORKSPACES_STORAGE_KEY,
  rememberWorkspace,
  saveRecentWorkspaces,
  workspaceBaseName,
} from './workspaces';

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    raw: map,
  };
}

describe('workspaces', () => {
  it('normalizeWorkspaceForCompare：大小写/斜杠/尾斜杠归一', () => {
    expect(normalizeWorkspaceForCompare('C:\\Work\\A\\')).toBe('c:/work/a');
    expect(normalizeWorkspaceForCompare('  c:/work/a  ')).toBe('c:/work/a');
    expect(normalizeWorkspaceForCompare('')).toBe('');
  });

  it('isSameWorkspace：同一目录不同写法视为相同；空串永不相等', () => {
    expect(isSameWorkspace('C:\\Work\\A', 'c:/work/a/')).toBe(true);
    expect(isSameWorkspace('C:\\Work\\A', 'C:\\Work\\B')).toBe(false);
    expect(isSameWorkspace('', '')).toBe(false);
  });

  it('workspaceBaseName：取最后一段；根路径回落原串', () => {
    expect(workspaceBaseName('C:\\Users\\xu\\Desktop\\proj')).toBe('proj');
    expect(workspaceBaseName('/home/xu/proj/')).toBe('proj');
    expect(workspaceBaseName('D:\\')).toBe('D:');
  });

  it('loadRecentWorkspaces：非法 JSON/非数组→[]；去重并截断', () => {
    expect(loadRecentWorkspaces(memoryStorage())).toEqual([]);
    expect(
      loadRecentWorkspaces(
        memoryStorage({ [RECENT_WORKSPACES_STORAGE_KEY]: '{not json' }),
      ),
    ).toEqual([]);
    expect(
      loadRecentWorkspaces(memoryStorage({ [RECENT_WORKSPACES_STORAGE_KEY]: '{"a":1}' })),
    ).toEqual([]);

    const many = Array.from({ length: MAX_RECENT_WORKSPACES + 3 }, (_, i) => `/w/${i}`);
    const list = loadRecentWorkspaces(
      memoryStorage({
        [RECENT_WORKSPACES_STORAGE_KEY]: JSON.stringify([
          '/w/0',
          '/W/0/',
          '   ',
          42,
          ...many,
        ]),
      }),
    );
    expect(list.length).toBe(MAX_RECENT_WORKSPACES);
    expect(list[0]).toBe('/w/0');
    expect(list).not.toContain('/W/0/');
  });

  it('rememberWorkspace：提到首位、去重、截断；空串不改变列表', () => {
    expect(rememberWorkspace(['/a', '/b'], '/b')).toEqual(['/b', '/a']);
    expect(rememberWorkspace(['/a'], '  ')).toEqual(['/a']);
    const long = Array.from({ length: MAX_RECENT_WORKSPACES }, (_, i) => `/w/${i}`);
    const next = rememberWorkspace(long, '/new');
    expect(next[0]).toBe('/new');
    expect(next.length).toBe(MAX_RECENT_WORKSPACES);
    expect(next).not.toContain(`/w/${MAX_RECENT_WORKSPACES - 1}`);
  });

  it('saveRecentWorkspaces：写 JSON；存储异常静默', () => {
    const storage = memoryStorage();
    saveRecentWorkspaces(storage, ['/a', '/b']);
    expect(JSON.parse(storage.raw.get(RECENT_WORKSPACES_STORAGE_KEY) ?? '[]')).toEqual([
      '/a',
      '/b',
    ]);
    expect(() =>
      saveRecentWorkspaces(
        {
          getItem: () => null,
          setItem: () => {
            throw new Error('quota');
          },
        },
        ['/a'],
      ),
    ).not.toThrow();
  });
});
