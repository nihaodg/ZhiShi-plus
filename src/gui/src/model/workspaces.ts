/**
 * 工作区（工作根目录）选择 — 纯逻辑。
 *
 * 全局 sidecar 的 `--agent-dir` 决定对话的根目录；GUI 允许用户挑选任意
 * 本地目录，并把最近使用的工作区记在 localStorage（与 theme 同口径，
 * 读写异常静默回落）。切换本身（停 sidecar → 用新目录重启）在 Rust 侧，
 * 本模块只负责路径比较 / 展示名 / 最近列表。
 *
 * Windows 路径比较不区分大小写、斜杠方向可混用（projects.json 存反斜杠、
 * 会话存正斜杠是既有坑）——比较前统一归一化。
 */

export const RECENT_WORKSPACES_STORAGE_KEY = 'zhishi.gui.recentWorkspaces';
export const MAX_RECENT_WORKSPACES = 8;

type StorageLike = {
  getItem(key: string): string | null;
  setItem?(key: string, value: string): void;
};

/** 比较用归一化：trim、反斜杠转正斜杠、去尾斜杠、小写。 */
export function normalizeWorkspaceForCompare(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/\/+$/g, '').toLowerCase();
}

/** 两个路径是否指向同一工作区（大小写/斜杠不敏感）。 */
export function isSameWorkspace(a: string, b: string): boolean {
  const na = normalizeWorkspaceForCompare(a);
  return na !== '' && na === normalizeWorkspaceForCompare(b);
}

/** 展示名：路径最后一段；根目录（`D:\` / `/`）回落原串。 */
export function workspaceBaseName(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? path;
}

/** 读最近工作区：非法 JSON / 非数组 / 非字符串项逐项丢弃，去重并截断。 */
export function loadRecentWorkspaces(storage?: StorageLike | null): string[] {
  try {
    const raw = storage?.getItem(RECENT_WORKSPACES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: string[] = [];
    for (const v of parsed) {
      if (typeof v !== 'string') continue;
      const path = v.trim();
      if (!path) continue;
      if (out.some((x) => isSameWorkspace(x, path))) continue;
      out.push(path);
      if (out.length >= MAX_RECENT_WORKSPACES) break;
    }
    return out;
  } catch {
    return [];
  }
}

/** 把 path 提到最近列表首位（去重、截断）；空串原样返回。 */
export function rememberWorkspace(list: readonly string[], path: string): string[] {
  const trimmed = path.trim();
  if (!trimmed) return [...list];
  return [trimmed, ...list.filter((x) => !isSameWorkspace(x, trimmed))].slice(
    0,
    MAX_RECENT_WORKSPACES,
  );
}

/** 持久化最近列表（异常静默——隐私模式等）。 */
export function saveRecentWorkspaces(
  storage: StorageLike | null | undefined,
  list: readonly string[],
): void {
  try {
    storage?.setItem?.(RECENT_WORKSPACES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // 静默：与 theme.ts 的读写兜底口径一致。
  }
}
