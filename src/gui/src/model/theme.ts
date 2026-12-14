/**
 * 主题模式（1.3.2 深浅色 + 自定义主色，纯逻辑）。
 *
 * styles.css 有两套浅色变量组：`body.light`（暖纸底 + 赭金）与
 * `body.plain`（白底 + 极浅灰画布 + 深青强调，标准 SaaS Light Mode）。
 * 切换 = 给 body 挂对应 class + localStorage 持久化；深色为默认
 * （:root 变量即深色）。自定义模式在底色（深/浅）之上再覆盖一组 CSS
 * 变量（主色 / 主色 RGB / 柔色底 / 用户气泡），由 applyThemeToDocument
 * 统一落到 body inline style。DOM 副作用（挂 class / 读写 localStorage
 * 的兜底）由 store 执行，本模块只放可单测的判定函数与颜色推导。
 */

export type ThemeMode = 'dark' | 'light' | 'plain' | 'custom';

/** 自定义主题的底色（决定沿用深色还是浅色的基础变量组）。 */
export type ThemeBase = 'dark' | 'light';

export interface CustomTheme {
  /** 主色（#rrggbb）。浅色底会先压暗再上屏，保证正文/反白按钮对比度。 */
  accent: string;
  base: ThemeBase;
}

/** localStorage 持久化键（与 1.3.0 样式占位一致的口径）。 */
export const THEME_STORAGE_KEY = 'zhishi.gui.theme';
export const CUSTOM_ACCENT_STORAGE_KEY = 'zhishi.gui.customAccent';
export const CUSTOM_BASE_STORAGE_KEY = 'zhishi.gui.customBase';

export const DEFAULT_CUSTOM_THEME: CustomTheme = { accent: '#c9a227', base: 'dark' };

/** 设置页主色预设（仍可用取色器自由选）。 */
export const CUSTOM_ACCENT_PRESETS: ReadonlyArray<{ name: string; accent: string }> = [
  { name: '琥珀', accent: '#c9a227' },
  { name: '青瓷', accent: '#5fa8ad' },
  { name: '绯红', accent: '#c06a76' },
  { name: '靛蓝', accent: '#7d8fd6' },
  { name: '苔绿', accent: '#7aa86a' },
];

/** 自定义模式覆盖的 CSS 变量名（切回深/浅色时要逐项清除）。 */
export const CUSTOM_THEME_CSS_VARS = [
  '--cyan',
  '--accent-rgb',
  '--cyan-dim',
  '--user-bubble',
  '--user-bubble-border',
] as const;

/** 切换下一主题（dark → light → plain → custom → dark）。 */
export function nextTheme(theme: ThemeMode): ThemeMode {
  if (theme === 'dark') return 'light';
  if (theme === 'light') return 'plain';
  if (theme === 'plain') return 'custom';
  return 'dark';
}

/** 未知值守卫（localStorage 可能是任意字符串）。 */
export function isThemeMode(v: unknown): v is ThemeMode {
  return v === 'dark' || v === 'light' || v === 'plain' || v === 'custom';
}

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(v: unknown): v is string {
  return typeof v === 'string' && HEX_RE.test(v);
}

function channel(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const h = isHexColor(hex) ? hex.slice(1) : DEFAULT_CUSTOM_THEME.accent.slice(1);
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function rgbHex(r: number, g: number, b: number): string {
  const to = (n: number): string => channel(n).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

/** 两色线性混合；weightA 是 a 的占比（0..1）。非法色回落默认主色。 */
export function mixColors(a: string, b: string, weightA: number): string {
  const w = Math.max(0, Math.min(1, weightA));
  const ca = hexToRgb(isHexColor(a) ? a : DEFAULT_CUSTOM_THEME.accent);
  const cb = hexToRgb(isHexColor(b) ? b : '#000000');
  return rgbHex(
    ca.r * w + cb.r * (1 - w),
    ca.g * w + cb.g * (1 - w),
    ca.b * w + cb.b * (1 - w),
  );
}

/** 按比例调暗（factor < 1）。 */
export function darken(hex: string, factor: number): string {
  const { r, g, b } = hexToRgb(hex);
  return rgbHex(r * factor, g * factor, b * factor);
}

/**
 * 自定义主题的 CSS 变量值。
 *
 * 浅色底上直接拿亮主色做正文/主按钮会撞对比度（白字压亮黄 ≈ 2.4:1），
 * 所以先把主色向近黑压到 58%，再生成柔色底/用户气泡——视觉仍是用户选的
 * 色相，只是明度落在可读区间；深色底保持原色。
 */
export function customThemeVars(custom: CustomTheme): Record<string, string> {
  const raw = isHexColor(custom.accent) ? custom.accent : DEFAULT_CUSTOM_THEME.accent;
  const accent = custom.base === 'light' ? mixColors(raw, '#1a1712', 0.58) : raw;
  const panel = custom.base === 'light' ? '#fcf8ee' : '#1c2125';
  const dim = mixColors(accent, panel, custom.base === 'light' ? 0.18 : 0.36);
  const bubble =
    custom.base === 'light'
      ? mixColors(accent, '#2b261c', 0.55)
      : mixColors(accent, '#0c1a1b', 0.3);
  const { r, g, b } = hexToRgb(accent);
  return {
    '--cyan': accent,
    '--accent-rgb': `${r}, ${g}, ${b}`,
    '--cyan-dim': dim,
    '--user-bubble': bubble,
    '--user-bubble-border': darken(bubble, 0.8),
  };
}

/**
 * 主题 → body class + 自定义变量。无 DOM（单测/SSR）时静默返回。
 * `light` 同时覆盖 custom 的浅色底（暖纸变量组）；`plain` 是独立的白底组，
 * 两者互斥并各自在切走时摘除。
 */
export function applyThemeToDocument(mode: ThemeMode, custom: CustomTheme): void {
  if (typeof document === 'undefined') return;
  const body = document.body;
  body.classList.toggle('light', mode === 'light' || (mode === 'custom' && custom.base === 'light'));
  body.classList.toggle('plain', mode === 'plain');
  const vars = mode === 'custom' ? customThemeVars(custom) : null;
  for (const key of CUSTOM_THEME_CSS_VARS) {
    if (vars && key in vars) body.style.setProperty(key, vars[key]);
    else body.style.removeProperty(key);
  }
}

/**
 * 读持久化主题：非法/缺失一律回落 'dark'（深色是默认）。
 * storage 可注入（单测）；读写异常静默回落（隐私模式等）。
 */
export function loadTheme(storage?: { getItem(k: string): string | null } | null): ThemeMode {
  try {
    const v = storage?.getItem(THEME_STORAGE_KEY);
    return isThemeMode(v) ? v : 'dark';
  } catch {
    return 'dark';
  }
}

/** 读持久化自定义主题（非法字段逐项回落缺省值）。 */
export function loadCustomTheme(
  storage?: { getItem(k: string): string | null } | null,
): CustomTheme {
  try {
    const accent = storage?.getItem(CUSTOM_ACCENT_STORAGE_KEY);
    const base = storage?.getItem(CUSTOM_BASE_STORAGE_KEY);
    return {
      accent: isHexColor(accent) ? accent : DEFAULT_CUSTOM_THEME.accent,
      base: base === 'light' ? 'light' : 'dark',
    };
  } catch {
    return { ...DEFAULT_CUSTOM_THEME };
  }
}

// ---------------------------------------------------------------------------
// 1.3.4：xterm 终端主题色（attach 终端模式随主题热更新）
// ---------------------------------------------------------------------------

/** xterm TerminalOptions.theme 形状（attach 终端只用三色）。 */
export interface XtermTheme {
  background: string;
  foreground: string;
  cursor: string;
}

/**
 * CSS 变量值 → xterm 主题色。DOM 读数（getComputedStyle）在 AttachView
 * 侧，本函数只做纯映射：空值回落深色默认（与 styles.css 的 :root 变量
 * 同口径）。cursor 复用 foreground（现有深浅色都是同色）。
 */
export function xtermThemeFromVars(background: string, foreground: string): XtermTheme {
  return {
    background: background || '#080a0e',
    foreground: foreground || '#d7dde7',
    cursor: foreground || '#d7dde7',
  };
}
