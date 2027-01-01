import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { GeistSans } from 'geist/font/sans';
import { GeistMono } from 'geist/font/mono';
import { AppShell } from '@/components/layout/AppShell';
import { AppProvider } from '@/providers/AppProvider';
import { ToastProvider } from '@/providers/ToastProvider';
import './globals.css';

export const metadata: Metadata = {
  title: {
    default: 'Session Studio — Self-Service Workshop Scheduling Portal',
    template: '%s · Session Studio',
  },
  description:
    'Self-service workshop scheduling portal demo: React, Next.js, TypeScript, Node.js BFF and domain API, PostgreSQL. Synthetic data only.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="font-sans antialiased">
        <ToastProvider>
          <AppProvider>
            <AppShell>{children}</AppShell>
          </AppProvider>
        </ToastProvider>
      </body>
    </html>
  );
}
