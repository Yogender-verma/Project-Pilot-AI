'use client';

import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { useTheme } from '@/lib/ThemeProvider';
import { cn } from '@/lib/utils';

export interface ThemeToggleProps {
  className?: string;
  size?: 'sm' | 'md';
}

export const ThemeToggle: React.FC<ThemeToggleProps> = ({
  className,
  size = 'md',
}) => {
  const { theme, toggleTheme } = useTheme();
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  const label = !mounted
    ? 'Switch theme'
    : `Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`;

  const padding = size === 'sm' ? 'p-2 rounded-xl' : 'p-3 rounded-2xl';
  const iconSize = size === 'sm' ? 'w-4 h-4' : 'w-5 h-5';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={label}
      title={label}
      data-testid="theme-toggle"
      className={cn(
        'border transition-all cursor-pointer hover:scale-105 active:scale-95 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]',
        padding,
        className,
      )}
      style={{
        borderColor: 'var(--border-medium)',
        color: 'var(--text-secondary)',
        backgroundColor: 'var(--hover-bg)',
      }}
    >
      {!mounted || theme === 'dark' ? (
        <Sun className={cn(iconSize, 'text-amber-400')} aria-hidden="true" />
      ) : (
        <Moon className={cn(iconSize, 'text-indigo-600')} aria-hidden="true" />
      )}
    </button>
  );
};
