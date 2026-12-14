/**
 * Kila 风格左侧栏（2.4 本地构建 UI 改版）。
 *
 * 结构对齐 Kila 的 AppShell 左栏：品牌行 + 新会话 + 搜索 + 线/会话列表 +
 * 底部导航（历史 / 环境 / 设置）+ 主题切换。数据全部复用既有 store：
 *   - line/list → s.lines（每个环境一条线，等价 Kila 的 session 列表）
 *   - switchToLine / runReset / refreshLines / setPage / openSideTab
 * 不引入新状态机，只做呈现层。
 */

import { useEffect, useMemo, useState } from 'react';
import type React from 'react';
import {
  Archive,
  Boxes,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sun,
  SunMedium,
} from 'lucide-react';
import { open as openDialog } from '@tauri-apps/plugin-dialog';

import { useGuiStore } from '../store/useGuiStore';
import { shortLineId, type LineRow } from '../model/lines';
import {
  isSameWorkspace,
  loadRecentWorkspaces,
  rememberWorkspace,
  saveRecentWorkspaces,
  workspaceBaseName,
} from '../model/workspaces';
import type { EnvEntry } from '../client/api';

const COLLAPSE_KEY = 'zhishi.gui.sidebarCollapsed';

function readCollapsed(): boolean {
  try {
    return window.localStorage.getItem(COLLAPSE_KEY) === '1';
  } catch {
    return false;
  }
}

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

type TauriInvoke = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

function tauriInvoke(): TauriInvoke | undefined {
  const w =
    typeof window !== 'undefined'
      ? (window as unknown as { __TAURI__?: { core?: { invoke?: TauriInvoke } } })
      : undefined;
  return w?.__TAURI__?.core?.invoke;
}

function errorText(err: unknown): string {
  return typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
}

function envLabel(envKey: string, envs: EnvEntry[]): string {
  if (!envKey) return '未锚定';
  if (envKey === 'host') return '本机 · 宿主';
  const id = envKey.startsWith('env:')
    ? envKey.slice(4)
    : envKey.startsWith('recipe:')
      ? envKey.slice(7)
      : envKey;
  const entry = envs.find((e) => e.id === id);
  return entry?.name?.trim() || entry?.id || envKey;
}

const DOT_TITLE: Record<LineRow['stateDot'], string> = {
  running: '运行中',
  idle: '在线空闲',
  cold: '冷线（引擎未起）',
};

function sortRows(rows: LineRow[]): LineRow[] {
  const rank = (r: LineRow): number => (r.active ? 0 : r.stateDot === 'running' ? 1 : r.stateDot === 'idle' ? 2 : 3);
  return [...rows].sort((a, b) => rank(a) - rank(b) || a.envKey.localeCompare(b.envKey));
}

export function LeftSidebar(): React.JSX.Element {
  const lines = useGuiStore((s) => s.lines);
  const linesLoading = useGuiStore((s) => s.linesLoading);
  const refreshLines = useGuiStore((s) => s.refreshLines);
  const switchToLine = useGuiStore((s) => s.switchToLine);
  const runReset = useGuiStore((s) => s.runReset);
  const envs = useGuiStore((s) => s.envs);
  const currentEnvKey = useGuiStore((s) => s.currentEnvKey);
  const workspace = useGuiStore((s) => s.workspace);
  const page = useGuiStore((s) => s.page);
  const setPage = useGuiStore((s) => s.setPage);
  const openHistoryPanel = useGuiStore((s) => s.openHistoryPanel);
  const openSettingsTab = useGuiStore((s) => s.openSettingsTab);
  const openSidePane = useGuiStore((s) => s.openSidePane);
  const theme = useGuiStore((s) => s.theme);
  const toggleTheme = useGuiStore((s) => s.toggleTheme);
  const connectionState = useGuiStore((s) => s.connectionState);
  const showToast = useGuiStore((s) => s.showToast);

  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [query, setQuery] = useState('');
  const [wsMenuOpen, setWsMenuOpen] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [recents, setRecents] = useState<string[]>(() => loadRecentWorkspaces(browserStorage()));

  useEffect(() => {
    if (connectionState === 'live' && lines.length === 0) void refreshLines();
  }, [connectionState, lines.length, refreshLines]);

  useEffect(() => {
    try {
      window.localStorage.setItem(COLLAPSE_KEY, collapsed ? '1' : '0');
    } catch {
      // 持久化失败不阻塞使用
    }
  }, [collapsed]);

  // 工作区菜单：点菜单/按钮以外的区域关闭（不做全屏遮罩，保持轻量）。
  useEffect(() => {
    if (!wsMenuOpen) return;
    const onDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null;
      if (!el?.closest('.ks-ws-menu') && !el?.closest('.ks-workspace-btn')) {
        setWsMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [wsMenuOpen]);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? lines.filter(
          (r) =>
            r.envKey.toLowerCase().includes(q) ||
            r.id.toLowerCase().includes(q) ||
            envLabel(r.envKey, envs).toLowerCase().includes(q),
        )
      : lines;
    return sortRows(base);
  }, [lines, envs, query]);

  const workspaceName = workspace ? workspaceBaseName(workspace) : '未选择工作区';
  const recentOther = useMemo(
    () => recents.filter((p) => !workspace || !isSameWorkspace(p, workspace)),
    [recents, workspace],
  );

  /** 切换工作区 = Rust 侧停旧全局 sidecar、用新 --agent-dir 重启，然后整页
   *  重连（新端口 + 新 chat:init 的 workspace）；旧工作区的线/会话留在磁盘。 */
  const switchWorkspace = async (target: string): Promise<void> => {
    const path = target.trim();
    if (!path || switching) return;
    if (workspace && isSameWorkspace(path, workspace)) {
      setWsMenuOpen(false);
      showToast('已在该工作区');
      return;
    }
    const invoke = tauriInvoke();
    if (!invoke) {
      showToast('仅桌面版支持切换工作区');
      return;
    }
    const next = rememberWorkspace(recents, path);
    setRecents(next);
    saveRecentWorkspaces(browserStorage(), next);
    setSwitching(true);
    try {
      await invoke('switch_workspace', { path });
      window.location.reload();
    } catch (err) {
      setSwitching(false);
      showToast(`切换工作区失败：${errorText(err)}`);
    }
  };

  const pickWorkspace = async (): Promise<void> => {
    if (switching) return;
    try {
      const picked = await openDialog({
        directory: true,
        multiple: false,
        title: '选择工作区目录',
      });
      const path = Array.isArray(picked) ? picked[0] : picked;
      if (typeof path === 'string' && path.trim()) await switchWorkspace(path);
    } catch (err) {
      showToast(`打开目录选择器失败：${errorText(err)}`);
    }
  };

  if (collapsed) {
    return (
      <aside className="kside kside-collapsed" aria-label="侧栏（已收起）">
        <div className="kside-panel">
          <button
            className="ks-rail-btn ks-brand-mini"
            title="展开侧栏"
            onClick={() => setCollapsed(false)}
          >
            <span className="ks-logo">Z</span>
          </button>
          <button className="ks-rail-btn" title="展开侧栏" onClick={() => setCollapsed(false)}>
            <PanelLeftOpen size={18} />
          </button>
          <button
            className="ks-rail-btn"
            title="新会话（重置当前线）"
            onClick={() => void runReset()}
          >
            <Plus size={18} />
          </button>
          <button className="ks-rail-btn" title="环境正门" onClick={() => setPage('gate')}>
            <Boxes size={18} />
          </button>
          <button
            className="ks-rail-btn"
            title="设置"
            onClick={() => openSettingsTab('model')}
          >
            <Settings size={18} />
          </button>
          <div className="ks-rail-spacer" />
          <button
            className="ks-rail-btn"
            title="切换主题（深色 → 浅色 → 标准浅色 → 自定义）"
            onClick={toggleTheme}
          >
            {theme === 'dark' ? (
              <Sun size={18} />
            ) : theme === 'light' ? (
              <SunMedium size={18} />
            ) : theme === 'plain' ? (
              <Palette size={18} />
            ) : (
              <Moon size={18} />
            )}
          </button>
        </div>
      </aside>
    );
  }

  return (
    <aside className="kside" aria-label="会话侧栏">
      <div className="kside-panel">
        <header className="ks-head">
          <span className="ks-logo">Z</span>
          <div className="ks-head-text">
            <span className="ks-brand">ZhiShi</span>
            <button
              type="button"
              className="ks-workspace-btn"
              title={workspace ? `工作区：${workspace}（点击切换）` : '选择工作区'}
              onClick={() => setWsMenuOpen((v) => !v)}
              disabled={switching}
            >
              <span className="ks-workspace">
                {switching ? '正在切换工作区…' : workspaceName}
              </span>
              <ChevronDown
                size={12}
                className={`ks-ws-caret ${wsMenuOpen ? 'open' : ''}`}
              />
            </button>
          </div>
          <button
            className="ks-icon-btn"
            title="收起侧栏"
            onClick={() => setCollapsed(true)}
          >
            <PanelLeftClose size={17} />
          </button>
        </header>

        {wsMenuOpen && (
          <div className="ks-ws-menu">
            <div className="ks-ws-title">工作区</div>
            {workspace && (
              <div className="ks-ws-current" title={workspace}>
                <FolderOpen size={13} />
                <div className="ks-ws-current-main">
                  <span className="ks-ws-name">{workspaceName}</span>
                  <span className="ks-ws-path">{workspace}</span>
                </div>
                <span className="ks-ws-badge">当前</span>
              </div>
            )}
            {recentOther.length > 0 && (
              <>
                <div className="ks-ws-title">最近使用</div>
                {recentOther.map((p) => (
                  <button
                    key={p}
                    type="button"
                    className="ks-ws-item"
                    title={p}
                    disabled={switching}
                    onClick={() => void switchWorkspace(p)}
                  >
                    <Folder size={13} />
                    <span className="ks-ws-item-main">
                      <span className="ks-ws-name">{workspaceBaseName(p)}</span>
                      <span className="ks-ws-path">{p}</span>
                    </span>
                  </button>
                ))}
              </>
            )}
            <div className="ks-ws-divider" />
            <button
              type="button"
              className="ks-ws-item ks-ws-pick"
              disabled={switching}
              onClick={() => void pickWorkspace()}
            >
              <FolderPlus size={14} />
              <span>选择目录…</span>
            </button>
            <div className="ks-ws-hint">
              切换后在该目录下恢复/新建对话；原工作区的线与会话保留在磁盘，随时可切回。
            </div>
          </div>
        )}

        <div className="ks-actions">
          <button className="ks-primary-btn" onClick={() => void runReset()}>
            <Plus size={15} />
            <span>新会话</span>
          </button>
          <button
            className="ks-icon-btn ks-refresh"
            title="刷新线列表（line/list）"
            onClick={() => void refreshLines()}
          >
            <RefreshCw size={15} className={linesLoading ? 'ks-spin' : undefined} />
          </button>
        </div>

        <div className="ks-search">
          <Search size={14} className="ks-search-icon" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索线 / 环境"
            spellCheck={false}
          />
        </div>

        <div className="ks-list-head">
          <span>线</span>
          <span className="ks-count">{rows.length}</span>
        </div>

        <div className="ks-list">
          {rows.length === 0 && (
            <div className="ks-empty">
              {linesLoading
                ? '拉取线清单…'
                : query
                  ? '没有匹配的线'
                  : currentEnvKey
                    ? '发出第一条消息即建线'
                    : '还没有线——先选一个环境'}
              <button className="ks-empty-btn" onClick={() => setPage('gate')}>
                打开环境正门 <ChevronRight size={13} />
              </button>
            </div>
          )}
          {rows.map((r) => (
            <button
              key={r.id}
              className={`ks-item${r.active ? ' on' : ''}`}
              title={`${r.envKey} · 归属 ${r.segLabel}${r.active ? ' · 当前线' : ''}`}
              onClick={() => {
                if (r.active) {
                  if (page !== 'chat') setPage('chat');
                  return;
                }
                void switchToLine(r.id);
              }}
            >
              <span className={`ks-dot ${r.stateDot}`} title={DOT_TITLE[r.stateDot]} />
              <span className="ks-item-main">
                <span className="ks-item-title">
                  {envLabel(r.envKey, envs)}
                  {r.envKey === currentEnvKey && <span className="ks-current">当前</span>}
                </span>
                <span className="ks-item-meta">
                  {shortLineId(r.id)}
                  <span className="ks-sep">·</span>
                  {r.shared ? '共享' : r.ownerLabel}
                  <span className="ks-sep">·</span>
                  {r.updatedLabel}
                </span>
              </span>
              {r.shared && <span className="ks-badge">共享</span>}
            </button>
          ))}
        </div>

        <nav className="ks-nav">
          <button
            className={`ks-nav-btn${page === 'history' ? ' on' : ''}`}
            onClick={() => void openHistoryPanel()}
          >
            <History size={16} />
            <span>历史</span>
          </button>
          <button
            className={`ks-nav-btn${page === 'gate' ? ' on' : ''}`}
            onClick={() => setPage('gate')}
          >
            <Boxes size={16} />
            <span>环境</span>
          </button>
          <button className="ks-nav-btn" onClick={() => openSidePane('archive')}>
            <Archive size={16} />
            <span>档案</span>
          </button>
          <button
            className="ks-nav-btn"
            onClick={() => openSettingsTab('model')}
          >
            <Settings size={16} />
            <span>设置</span>
          </button>
          <button
            className="ks-nav-btn ks-theme"
            title="切换主题（深色 → 浅色 → 标准浅色 → 自定义）"
            onClick={toggleTheme}
          >
            {theme === 'dark' ? (
              <Sun size={16} />
            ) : theme === 'light' ? (
              <SunMedium size={16} />
            ) : theme === 'plain' ? (
              <Palette size={16} />
            ) : (
              <Moon size={16} />
            )}
            <span>
              {theme === 'dark'
                ? '浅色'
                : theme === 'light'
                  ? '标准浅色'
                  : theme === 'plain'
                    ? '自定义'
                    : '深色'}
            </span>
          </button>
        </nav>
      </div>
    </aside>
  );
}
