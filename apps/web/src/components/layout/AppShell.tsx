'use client';

import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  Info,
  LayoutDashboard,
  Loader2,
  Megaphone,
  Plus,
  RefreshCw,
  Sparkles,
  Store,
} from 'lucide-react';
import { buttonStyles, Button } from '@/components/ui/Button';
import { cx } from '@/lib/cx';
import { useApp } from '@/providers/AppProvider';
import { AboutModal } from './AboutModal';
import { Logo } from './Logo';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

const ABOUT_STORAGE_KEY = 'session-studio:about-seen';

const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard, exact: true },
  { href: '/sessions', label: 'Sessions', icon: Megaphone, exact: false },
  { href: '/schedule', label: 'Schedule', icon: Store, exact: false },
] as const;

function isActive(pathname: string, href: string, exact: boolean): boolean {
  if (exact) return pathname === '/';
  return pathname === href || pathname.startsWith(`${href}/`);
}

function BootScreen() {
  return (
    <div className="app-backdrop flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <Logo />
      <div className="flex items-center gap-2 text-sm text-muted">
        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin text-accent" />
        Loading your workspace…
      </div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const { context, workspace, booting, error, reload } = useApp();
  const pathname = usePathname();
  const [aboutOpen, setAboutOpen] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(ABOUT_STORAGE_KEY) !== '1') setAboutOpen(true);
    } catch {
      setAboutOpen(true);
    }
  }, []);

  const closeAbout = useCallback(() => {
    setAboutOpen(false);
    try {
      window.localStorage.setItem(ABOUT_STORAGE_KEY, '1');
    } catch {
      // Storage unavailable (private mode): closing still works for this visit.
    }
  }, []);

  if (error) {
    return (
      <div className="app-backdrop flex min-h-screen items-center justify-center p-6">
        <div className="glass-card w-full max-w-md rounded-3xl p-7 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-500/10 text-rose-300">
            <RefreshCw aria-hidden="true" className="h-5 w-5" />
          </div>
          <h1 className="text-lg font-semibold text-ink">We couldn&apos;t load your workspace</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">{error}</p>
          <Button className="mt-6" onClick={reload}>
            <RefreshCw aria-hidden="true" className="h-4 w-4" />
            Try again
          </Button>
        </div>
      </div>
    );
  }

  if (booting || !context || !workspace) return <BootScreen />;

  const { features } = context;

  return (
    <div className="app-backdrop min-h-screen">
      <div className="flex min-h-screen w-full">
        <aside className="sticky top-0 hidden h-screen w-[268px] shrink-0 flex-col border-r border-line/80 bg-bg-soft/50 px-5 py-6 lg:flex">
          <Logo />
          <nav aria-label="Primary" className="mt-9 space-y-1">
            {NAV.map((item) => {
              const active = isActive(pathname, item.href, item.exact);
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cx(
                    'group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-all duration-200',
                    active
                      ? 'bg-gradient-to-r from-accent/20 to-accent/5 text-ink shadow-[inset_0_0_0_1px_rgba(139,123,255,0.25)]'
                      : 'text-muted hover:bg-white/[0.04] hover:text-ink',
                  )}
                >
                  <Icon
                    aria-hidden="true"
                    className={cx(
                      'h-4 w-4 transition-colors',
                      active ? 'text-accent' : 'text-faint group-hover:text-muted',
                    )}
                  />
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="mt-8 rounded-2xl border border-line bg-white/[0.02] p-4">
            <div className="flex items-center gap-2 text-[0.66rem] font-semibold uppercase tracking-[0.18em] text-faint">
              <Sparkles aria-hidden="true" className="h-3.5 w-3.5 text-accent" />
              Demo workspace
            </div>
            <div className="mt-3 flex items-center gap-3">
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold"
                style={{ backgroundColor: `${workspace.accent}26`, color: workspace.accent }}
                aria-hidden="true"
              >
                {workspace.initials}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-ink">{workspace.name}</p>
                <p className="truncate text-xs text-muted">
                  {workspace.operator.name} · {workspace.operator.role}
                </p>
              </div>
            </div>
            <p className="mt-3 text-[0.7rem] leading-relaxed text-faint">
              Synthetic demo data. Scheduling is{' '}
              {features.scheduling ? 'enabled' : 'in dark launch'}.
            </p>
          </div>

          <p className="mt-auto pt-6 text-[0.68rem] leading-relaxed text-faint">
            Independent demo by <span className="text-muted">Santiago Arcila Guzmán</span>.
          </p>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 border-b border-line/70 bg-bg/70 backdrop-blur-xl">
            <div className="flex h-16 items-center gap-3 px-4 sm:px-6 lg:px-8">
              <div className="lg:hidden">
                <Logo compact />
              </div>
              <div className="ml-auto flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setAboutOpen(true)}
                  aria-label="About this demo"
                  title="About this demo"
                  className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-white/[0.03] px-3 text-sm font-medium text-muted transition-colors hover:border-line-strong hover:bg-white/[0.05] hover:text-ink"
                >
                  <Info aria-hidden="true" className="h-4 w-4" />
                  <span className="hidden sm:inline">About</span>
                </button>
                <WorkspaceSwitcher />
                <Link href="/sessions/new" className={buttonStyles('primary', 'md', 'h-10 px-3.5')}>
                  <Plus aria-hidden="true" className="h-4 w-4" />
                  <span className="hidden sm:inline">New session</span>
                  <span className="sr-only sm:hidden">New session</span>
                </Link>
              </div>
            </div>
            <nav
              aria-label="Primary mobile"
              className="flex gap-1 overflow-x-auto border-t border-line/60 px-3 py-2 lg:hidden"
            >
              {NAV.map((item) => {
                const active = isActive(pathname, item.href, item.exact);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'flex items-center gap-2 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition-colors',
                      active ? 'bg-accent/15 text-ink' : 'text-muted hover:text-ink',
                    )}
                  >
                    <Icon aria-hidden="true" className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </header>

          <main className="flex-1">
            <div className="mx-auto w-full max-w-[1360px] px-4 py-6 sm:px-6 lg:px-9 lg:py-9">
              {children}
            </div>
          </main>

          <footer className="mx-auto w-full max-w-[1360px] px-4 pb-8 text-xs leading-relaxed text-faint sm:px-6 lg:px-9">
            Session Studio · Synthetic data · Built by Santiago Arcila Guzmán · Next.js · TypeScript
            · Node.js · PostgreSQL
          </footer>
        </div>
      </div>
      <AboutModal open={aboutOpen} onClose={closeAbout} />
    </div>
  );
}
