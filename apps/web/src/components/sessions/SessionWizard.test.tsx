import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PROBLEM_TYPES,
  type SessionMutationResponse,
  type WorkspaceContextResponse,
} from '@mcp/shared';
import { ToastProvider } from '@/providers/ToastProvider';
import { ApiClientError } from '@/lib/api';
import { SessionWizard } from './SessionWizard';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
}));

const apiFetchMock = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, apiFetch: (...args: unknown[]) => apiFetchMock(...args) };
});

const baseContext: WorkspaceContextResponse = {
  workspace: {
    id: 'northstar',
    name: 'Northstar Academy',
    tagline: 'Hands-on workshops for data and product teams',
    initials: 'NA',
    accent: '#818cf8',
    operator: { name: 'Maya Chen', role: 'Program Operations' },
  },
  tracks: [
    {
      id: 'data',
      label: 'Data & AI',
      description: 'Analytics, SQL and applied machine learning',
      accent: '#818cf8',
    },
    {
      id: 'product',
      label: 'Product',
      description: 'Discovery, delivery and product strategy',
      accent: '#2dd4bf',
    },
  ],
  features: { scheduling: true },
  meta: { generatedAt: '2027-03-10T12:00:00.000Z', degraded: [] },
};

let currentContext: WorkspaceContextResponse = baseContext;

vi.mock('@/providers/AppProvider', () => ({
  useApp: () => ({ workspaceId: 'northstar' }),
  useWorkspace: () => currentContext,
}));

function mutationResponse(id: string, title: string): SessionMutationResponse {
  return {
    session: {
      id,
      workspaceId: 'northstar',
      title,
      description: null,
      track: 'product',
      capacity: 20,
      startsAt: '2027-03-12T09:00:00.000Z',
      endsAt: '2027-03-26T23:59:00.000Z',
      status: 'scheduled',
      createdAt: '2027-03-10T12:00:00.000Z',
      updatedAt: '2027-03-10T12:00:00.000Z',
      endedAt: null,
    },
  };
}

function renderWizard() {
  return render(
    <ToastProvider>
      <SessionWizard mode="create" />
    </ToastProvider>,
  );
}

beforeEach(() => {
  pushMock.mockReset();
  apiFetchMock.mockReset();
  currentContext = baseContext;
});

describe('SessionWizard', () => {
  it('blocks step 1 until the title is valid and shows inline errors', async () => {
    const user = userEvent.setup();
    renderWizard();

    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(await screen.findByText('Title must be at least 3 characters')).toBeInTheDocument();
    expect(screen.getByLabelText(/session title/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/seat capacity/i)).not.toBeInTheDocument();
  });

  it('schedules a session in three steps with the chosen track and capacity preset', async () => {
    const user = userEvent.setup();
    apiFetchMock.mockResolvedValue(mutationResponse('ses-1', 'Hands-on Analytics with SQL'));
    renderWizard();

    await user.type(screen.getByLabelText(/session title/i), 'Hands-on Analytics with SQL');
    await user.click(screen.getByRole('radio', { name: /product/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    const capacityInput = screen.getByLabelText(/seat capacity/i);
    expect(capacityInput).toHaveValue(25);
    await user.click(screen.getByRole('button', { name: '30 seats' }));
    expect(capacityInput).toHaveValue(30);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /schedule session/i }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [path, options] = apiFetchMock.mock.calls[0] as [
      string,
      {
        method: string;
        workspaceId: string;
        body: Record<string, unknown>;
        idempotencyKey: string;
      },
    ];
    expect(path).toBe('/api/v1/sessions');
    expect(options.method).toBe('POST');
    expect(options.workspaceId).toBe('northstar');
    expect(options.idempotencyKey).toMatch(/^session-/);
    expect(options.body).toMatchObject({
      title: 'Hands-on Analytics with SQL',
      track: 'product',
      capacity: 30,
      intent: 'schedule',
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/sessions/detail?id=ses-1'));
    expect(await screen.findByText('Session scheduled')).toBeInTheDocument();
  });

  it('hides scheduling and saves a draft when the feature flag is off', async () => {
    currentContext = { ...baseContext, features: { scheduling: false } };
    const user = userEvent.setup();
    apiFetchMock.mockResolvedValue(mutationResponse('ses-2', 'Dark launch draft'));
    renderWizard();

    await user.type(screen.getByLabelText(/session title/i), 'Dark launch draft');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(screen.queryByRole('button', { name: /schedule session/i })).not.toBeInTheDocument();
    expect(screen.getByText(/scheduling is in dark launch/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /save as draft/i }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [, options] = apiFetchMock.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(options.body.intent).toBe('draft');
  });

  it('validates the seat capacity range and sends a custom integer capacity', async () => {
    const user = userEvent.setup();
    apiFetchMock.mockResolvedValue(mutationResponse('ses-3', 'Custom capacity draft'));
    renderWizard();

    await user.type(screen.getByLabelText(/session title/i), 'Custom capacity draft');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    const capacityInput = screen.getByLabelText(/seat capacity/i);
    await user.clear(capacityInput);
    await user.type(capacityInput, '0');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    expect(await screen.findByText('Capacity must be between 1 and 500 seats')).toBeInTheDocument();

    await user.clear(capacityInput);
    await user.type(capacityInput, '18');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /save draft/i }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [, options] = apiFetchMock.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(options.body).toMatchObject({
      capacity: 18,
      intent: 'draft',
    });
  });

  it('shows server conflicts such as overlapping sessions without leaving the wizard', async () => {
    const user = userEvent.setup();
    apiFetchMock.mockRejectedValue(
      new ApiClientError({
        type: PROBLEM_TYPES.overlapConflict,
        title: 'Session overlaps another session',
        status: 409,
        detail: 'Overlaps with "SQL Office Hours (pilot)" in the same track.',
      }),
    );
    renderWizard();

    await user.type(screen.getByLabelText(/session title/i), 'Overlapping workshop');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /schedule session/i }));

    const alerts = await screen.findAllByRole('alert');
    const banner = alerts.find((element) =>
      element.textContent?.includes('Session overlaps another session'),
    );
    expect(banner).toBeDefined();
    expect(banner).toHaveTextContent('Overlaps with "SQL Office Hours (pilot)"');
    expect(pushMock).not.toHaveBeenCalled();
  });
});
