import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { StatusBar, Style } from '@capacitor/status-bar';
import { isNativeAndroid, RideSystemUi } from '../native/plugins';
import { getAppSetting, setAppSetting } from '../services/repository';

export type ThemeMode = 'light' | 'dark' | 'system';
export type ResolvedTheme = 'light' | 'dark';

const STORAGE_KEY = 'rrn_theme_mode';
const SETTING_KEY = 'app_theme_mode';

const THEME_COLORS: Record<ResolvedTheme, { bg: string; bar: string }> = {
  light: { bg: '#f8fafc', bar: '#ffffff' },
  dark: { bg: '#0b1120', bar: '#0b1120' },
};

function readSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function readInitialMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
  } catch {
    // ignore storage access errors
  }
  return 'system';
}

function applyThemeToDom(mode: ThemeMode, resolved: ResolvedTheme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDark = resolved === 'dark';
  root.classList.toggle('dark', isDark);
  root.dataset.themeMode = mode;
  root.dataset.resolvedTheme = resolved;
  root.style.colorScheme = resolved;
  root.style.backgroundColor = THEME_COLORS[resolved].bg;

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', THEME_COLORS[resolved].bar);
  }
}

async function syncNativeAndroidBars(mode: ThemeMode, resolved: ResolvedTheme) {
  if (!isNativeAndroid()) return;
  const isDark = resolved === 'dark';
  const colors = THEME_COLORS[resolved];

  // Primary: custom native plugin that updates StatusBar + NavigationBar + Window/WebView bg + SharedPrefs
  try {
    await RideSystemUi.setSystemBars({
      themeMode: mode,
      isDark,
      statusBarColor: colors.bar,
      navigationBarColor: colors.bar,
    });
  } catch {
    // Fallback to @capacitor/status-bar if native plugin isn't present
    try {
      await StatusBar.setStyle({ style: isDark ? Style.Dark : Style.Light });
      await StatusBar.setBackgroundColor({ color: colors.bar });
    } catch {
      // ignore
    }
  }
}

interface ThemeContextValue {
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  isDark: boolean;
  setThemeMode: (mode: ThemeMode) => void;
  cycleThemeMode: () => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(readInitialMode);
  const [systemDark, setSystemDark] = useState<boolean>(readSystemPrefersDark);

  // Sync persisted SQLite app_settings on startup (non-blocking, local device preference only)
  useEffect(() => {
    let active = true;
    getAppSetting(SETTING_KEY)
      .then((val) => {
        if (!active) return;
        if (val === 'light' || val === 'dark' || val === 'system') {
          setThemeModeState(val);
          try {
            localStorage.setItem(STORAGE_KEY, val);
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Listen to OS/browser prefers-color-scheme changes in real time
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    setSystemDark(media.matches);
    if (media.addEventListener) {
      media.addEventListener('change', onChange);
      return () => media.removeEventListener('change', onChange);
    }
    media.addListener(onChange);
    return () => media.removeListener(onChange);
  }, []);

  const resolvedTheme: ResolvedTheme = useMemo(() => {
    if (themeMode === 'dark') return 'dark';
    if (themeMode === 'light') return 'light';
    return systemDark ? 'dark' : 'light';
  }, [themeMode, systemDark]);

  // Apply to DOM + Android Status/Navigation bars whenever mode or system theme changes
  useEffect(() => {
    applyThemeToDom(themeMode, resolvedTheme);
    syncNativeAndroidBars(themeMode, resolvedTheme).catch(() => {});
  }, [themeMode, resolvedTheme]);

  const setThemeMode = useCallback((next: ThemeMode) => {
    setThemeModeState(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // ignore
    }
    setAppSetting(SETTING_KEY, next).catch(() => {});
  }, []);

  const cycleThemeMode = useCallback(() => {
    setThemeModeState((prev) => {
      const next: ThemeMode = prev === 'light' ? 'dark' : prev === 'dark' ? 'system' : 'light';
      try {
        localStorage.setItem(STORAGE_KEY, next);
      } catch {
        // ignore
      }
      setAppSetting(SETTING_KEY, next).catch(() => {});
      return next;
    });
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      themeMode,
      resolvedTheme,
      isDark: resolvedTheme === 'dark',
      setThemeMode,
      cycleThemeMode,
    }),
    [themeMode, resolvedTheme, setThemeMode, cycleThemeMode]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    return {
      themeMode: 'system',
      resolvedTheme: 'light',
      isDark: false,
      setThemeMode: () => {},
      cycleThemeMode: () => {},
    };
  }
  return ctx;
}
