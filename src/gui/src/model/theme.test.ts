/**
 * 主题模式纯函数单测：切换 / 守卫 / 持久化读取 / 自定义主色推导。
 */

import { describe, expect, it } from 'vitest';

import {
  applyThemeToDocument,
  CUSTOM_ACCENT_STORAGE_KEY,
  CUSTOM_BASE_STORAGE_KEY,
  CUSTOM_ACCENT_PRESETS,
  customThemeVars,
  DEFAULT_CUSTOM_THEME,
  isHexColor,
  isThemeMode,
  loadCustomTheme,
  loadTheme,
  nextTheme,
  THEME_STORAGE_KEY,
  xtermThemeFromVars,
} from './theme';

describe('theme', () => {
  it('nextTheme dark → light → plain → custom → dark 循环', () => {
    expect(nextTheme('dark')).toBe('light');
    expect(nextTheme('light')).toBe('plain');
    expect(nextTheme('plain')).toBe('custom');
    expect(nextTheme('custom')).toBe('dark');
  });

  it('isThemeMode 认 dark/light/plain/custom', () => {
    expect(isThemeMode('dark')).toBe(true);
    expect(isThemeMode('light')).toBe(true);
    expect(isThemeMode('plain')).toBe(true);
    expect(isThemeMode('custom')).toBe(true);
    expect(isThemeMode('system')).toBe(false);
    expect(isThemeMode(undefined)).toBe(false);
  });

  it('loadTheme：合法值读取；非法/缺失回落 dark（深色为默认）', () => {
    expect(loadTheme({ getItem: () => 'light' })).toBe('light');
    expect(loadTheme({ getItem: () => 'plain' })).toBe('plain');
    expect(loadTheme({ getItem: () => 'custom' })).toBe('custom');
    expect(loadTheme({ getItem: () => 'dark' })).toBe('dark');
    expect(loadTheme({ getItem: () => 'solarized' })).toBe('dark');
    expect(loadTheme({ getItem: () => null })).toBe('dark');
    expect(loadTheme(undefined)).toBe('dark');
    expect(loadTheme(null)).toBe('dark');
  });

  it('loadTheme 存储异常静默回落 dark', () => {
    expect(
      loadTheme({
        getItem: () => {
          throw new Error('denied');
        },
      }),
    ).toBe('dark');
  });

  it('loadCustomTheme：合法值读取；非法字段逐项回落', () => {
    const store = new Map<string, string>([
      [CUSTOM_ACCENT_STORAGE_KEY, '#123456'],
      [CUSTOM_BASE_STORAGE_KEY, 'light'],
    ]);
    expect(loadCustomTheme({ getItem: (k) => store.get(k) ?? null })).toEqual({
      accent: '#123456',
      base: 'light',
    });

    expect(loadCustomTheme({ getItem: () => 'not-a-color' })).toEqual({
      accent: DEFAULT_CUSTOM_THEME.accent,
      base: 'dark',
    });
    expect(loadCustomTheme(undefined)).toEqual(DEFAULT_CUSTOM_THEME);
  });

  it('loadCustomTheme 存储异常静默回落缺省', () => {
    expect(
      loadCustomTheme({
        getItem: () => {
          throw new Error('denied');
        },
      }),
    ).toEqual(DEFAULT_CUSTOM_THEME);
  });

  it('isHexColor 只认 #rrggbb', () => {
    expect(isHexColor('#c9a227')).toBe(true);
    expect(isHexColor('#C9A227')).toBe(true);
    expect(isHexColor('#fff')).toBe(false);
    expect(isHexColor('c9a227')).toBe(false);
    expect(isHexColor(undefined)).toBe(false);
  });

  it('customThemeVars：深色底保留原主色', () => {
    const vars = customThemeVars({ accent: '#5fa8ad', base: 'dark' });
    expect(vars['--cyan']).toBe('#5fa8ad');
    expect(vars['--accent-rgb']).toBe('95, 168, 173');
    expect(vars['--cyan-dim']).toMatch(/^#[0-9a-f]{6}$/);
    expect(vars['--user-bubble']).toMatch(/^#[0-9a-f]{6}$/);
    expect(vars['--user-bubble-border']).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('customThemeVars：浅色底自动压暗主色（保证对比度）', () => {
    const vars = customThemeVars({ accent: '#c9a227', base: 'light' });
    expect(vars['--cyan']).not.toBe('#c9a227');
    expect(vars['--cyan']).toMatch(/^#[0-9a-f]{6}$/);
    // 压暗后的主色更接近近黑：各通道应低于原色。
    const rgb = vars['--accent-rgb'].split(', ').map(Number);
    expect(rgb[0]).toBeLessThan(201);
    expect(rgb[1]).toBeLessThan(162);
  });

  it('预设色板都是合法 #rrggbb', () => {
    expect(CUSTOM_ACCENT_PRESETS.length).toBeGreaterThan(0);
    for (const p of CUSTOM_ACCENT_PRESETS) expect(isHexColor(p.accent)).toBe(true);
  });

  it('applyThemeToDocument 无 DOM 时静默返回', () => {
    expect(() => applyThemeToDocument('custom', DEFAULT_CUSTOM_THEME)).not.toThrow();
  });

  it('applyThemeToDocument：plain 与 light 互斥，切走时摘除对应 class', () => {
    const classes = new Set<string>();
    const vars = new Map<string, string>();
    const g = globalThis as { document?: unknown };
    const prevDoc = g.document;
    g.document = {
      body: {
        classList: {
          toggle(name: string, on: boolean) {
            if (on) classes.add(name);
            else classes.delete(name);
          },
        },
        style: {
          setProperty(k: string, v: string) {
            vars.set(k, v);
          },
          removeProperty(k: string) {
            vars.delete(k);
          },
        },
      },
    };
    try {
      applyThemeToDocument('plain', DEFAULT_CUSTOM_THEME);
      expect(classes.has('plain')).toBe(true);
      expect(classes.has('light')).toBe(false);

      applyThemeToDocument('light', DEFAULT_CUSTOM_THEME);
      expect(classes.has('light')).toBe(true);
      expect(classes.has('plain')).toBe(false);

      // custom 浅色底沿用暖纸 light 组，且清掉自定义 inline 变量。
      applyThemeToDocument('custom', { accent: '#c9a227', base: 'light' });
      expect(classes.has('light')).toBe(true);
      expect(classes.has('plain')).toBe(false);
      expect(vars.get('--cyan')).toBeTruthy();

      applyThemeToDocument('dark', DEFAULT_CUSTOM_THEME);
      expect(classes.size).toBe(0);
      expect(vars.size).toBe(0);
    } finally {
      if (prevDoc === undefined) delete g.document;
      else g.document = prevDoc;
    }
  });

  it('持久化键口径固定', () => {
    expect(THEME_STORAGE_KEY).toBe('zhishi.gui.theme');
    expect(CUSTOM_ACCENT_STORAGE_KEY).toBe('zhishi.gui.customAccent');
    expect(CUSTOM_BASE_STORAGE_KEY).toBe('zhishi.gui.customBase');
  });

  it('xtermThemeFromVars：CSS 变量值直映射，cursor 复用 foreground', () => {
    expect(xtermThemeFromVars('#eceef2', '#1c2430')).toEqual({
      background: '#eceef2',
      foreground: '#1c2430',
      cursor: '#1c2430',
    });
  });

  it('xtermThemeFromVars：空值回落深色默认（与 :root 变量同口径）', () => {
    expect(xtermThemeFromVars('', '')).toEqual({
      background: '#080a0e',
      foreground: '#d7dde7',
      cursor: '#d7dde7',
    });
    expect(xtermThemeFromVars('', '#f00')).toEqual({
      background: '#080a0e',
      foreground: '#f00',
      cursor: '#f00',
    });
  });
});
