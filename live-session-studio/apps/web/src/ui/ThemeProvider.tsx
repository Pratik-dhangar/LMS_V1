import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Moon, Sun } from 'lucide-react';
import { IconButton } from './primitives';

type Theme = 'light' | 'dark';
export const themeStorageKey = 'lss-theme';
const themeQuery = '(prefers-color-scheme: dark)';
const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null);
const themeLabels = { light: 'Switch to dark theme', dark: 'Switch to light theme' };

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [override, setOverride] = useState<Theme | null>(() => {
    const value = window.localStorage.getItem(themeStorageKey);
    return value === 'light' || value === 'dark' ? value : null;
  });
  const [systemDark, setSystemDark] = useState(() => window.matchMedia?.(themeQuery).matches ?? false);
  const theme = override ?? (systemDark ? 'dark' : 'light');

  useEffect(() => {
    const media = window.matchMedia?.(themeQuery);
    if (!media) return;
    const update = (event: MediaQueryListEvent) => setSystemDark(event.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    window.localStorage.setItem(themeStorageKey, next);
    setOverride(next);
  };

  return <ThemeContext.Provider value={{ theme, toggle }}>{children}</ThemeContext.Provider>;
}

export function ThemeButton() {
  const context = useContext(ThemeContext);
  if (!context) throw new Error('ThemeButton requires ThemeProvider');
  const { theme, toggle } = context;
  return (
    <IconButton label={themeLabels[theme]} onClick={toggle}>
      {theme === 'dark' ? <Sun aria-hidden /> : <Moon aria-hidden />}
    </IconButton>
  );
}
