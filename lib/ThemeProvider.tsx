'use client';

import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

export type Theme = 'dark' | 'light';

interface ThemeContextValue {
  theme: Theme;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export const THEME_STORAGE_KEY = 'projectpilot-theme';
const LEGACY_ACCENT_STORAGE_KEY = 'projectpilot-accent';

function getSystemPreferredTheme(): Theme {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return 'dark';
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

function applyThemeToDocument(theme: Theme) {
  const root = document.documentElement;
  root.setAttribute('data-theme', theme);
  root.classList.toggle('dark', theme === 'dark');
  root.style.colorScheme = theme;
  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute('content', theme === 'light' ? '#f3f2ff' : '#050505');
  }
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setThemeState] = useState<Theme>('dark');
  const initializedRef = useRef(false);
  const userChosenRef = useRef(false);

  useEffect(() => {
    let initialTheme: Theme = 'dark';
    try {
      const stored = localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === 'light' || stored === 'dark') {
        initialTheme = stored;
        userChosenRef.current = true;
      } else {
        initialTheme = getSystemPreferredTheme();
      }

      if (localStorage.getItem(LEGACY_ACCENT_STORAGE_KEY) !== null) {
        localStorage.removeItem(LEGACY_ACCENT_STORAGE_KEY);
      }
      document.documentElement.style.removeProperty('--color-primary');
      document.documentElement.style.removeProperty('--color-primary-rgb');
    } catch {
      initialTheme = getSystemPreferredTheme();
    }

    initializedRef.current = true;
    setThemeState(initialTheme);
    applyThemeToDocument(initialTheme);

    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }

    const media = window.matchMedia('(prefers-color-scheme: light)');
    const handleSystemChange = (event: MediaQueryListEvent) => {
      if (!userChosenRef.current) {
        const next: Theme = event.matches ? 'light' : 'dark';
        setThemeState(next);
      }
    };

    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', handleSystemChange);
      return () => media.removeEventListener('change', handleSystemChange);
    }
    return undefined;
  }, []);

  useEffect(() => {
    if (!initializedRef.current) return;
    applyThemeToDocument(theme);

    try {
      if (userChosenRef.current) {
        localStorage.setItem(THEME_STORAGE_KEY, theme);
      }
    } catch {
      // Ignore localStorage errors.
    }
  }, [theme]);

  const toggleTheme = useCallback(() => {
    userChosenRef.current = true;
    setThemeState((prev) => {
      const next = prev === 'dark' ? 'light' : 'dark';
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // Ignore localStorage errors.
      }
      return next;
    });
  }, []);

  const setTheme = useCallback((next: Theme) => {
    userChosenRef.current = true;
    try {
      localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore localStorage errors.
    }
    setThemeState(next);
  }, []);

  return (
    <ThemeContext.Provider
      value={{
        theme,
        toggleTheme,
        setTheme,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

const FALLBACK_THEME_CONTEXT: ThemeContextValue = {
  theme: 'dark',
  toggleTheme: () => {},
  setTheme: () => {},
};

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  return ctx ?? FALLBACK_THEME_CONTEXT;
}
