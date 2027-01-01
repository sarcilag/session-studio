import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { WorkspaceContextResponse } from '@mcp/shared';
import { AppShell } from './AppShell';

vi.mock('next/navigation', () => ({
  usePathname: () => '/',
}));

const context: WorkspaceContextResponse = {
  workspace: {
    id: 'northstar',
    name: 'Northstar Academy',
    tagline: 'Hands-on workshops for data and product teams',
    initials: 'NA',
    accent: '#818cf8',
    operator: { name: 'Maya Chen', role: 'Program Operations' },
  },
  tracks: [],
  features: { scheduling: true },
  meta: { generatedAt: '2027-03-10T12:00:00.000Z', degraded: [] },
};

vi.mock('@/providers/AppProvider', () => ({
  useApp: () => ({
    workspaces: [context.workspace],
    workspaceId: 'northstar',
    workspace: context.workspace,
    context,
    booting: false,
    error: null,
    switchWorkspace: vi.fn(),
    reload: vi.fn(),
  }),
}));

beforeEach(() => {
  window.localStorage.clear();
});

describe('AppShell intro modal', () => {
  it('opens automatically on a first visit and closes on any click', async () => {
    render(
      <AppShell>
        <p>Overview content</p>
      </AppShell>,
    );

    expect(await screen.findByRole('dialog', { name: /session studio/i })).toBeInTheDocument();
    fireEvent.click(screen.getByText(/self-service portal for training providers/i));

    expect(screen.queryByRole('dialog', { name: /session studio/i })).not.toBeInTheDocument();
    expect(window.localStorage.getItem('session-studio:about-seen')).toBe('1');
  });

  it('stays closed after dismissal and reopens from the About button', () => {
    window.localStorage.setItem('session-studio:about-seen', '1');
    render(
      <AppShell>
        <p>Overview content</p>
      </AppShell>,
    );

    expect(screen.queryByRole('dialog', { name: /session studio/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /about this demo/i }));
    expect(screen.getByRole('dialog', { name: /session studio/i })).toBeInTheDocument();
  });
});
