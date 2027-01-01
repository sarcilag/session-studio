import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PROBLEM_TYPES, type CampaignMutationResponse, type SessionResponse } from '@mcp/shared';
import { ToastProvider } from '@/providers/ToastProvider';
import { ApiClientError } from '@/lib/api';
import { CampaignWizard } from './CampaignWizard';

const pushMock = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn(), refresh: vi.fn() }),
}));

const apiFetchMock = vi.fn();
vi.mock('@/lib/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api')>();
  return { ...actual, apiFetch: (...args: unknown[]) => apiFetchMock(...args) };
});

const baseSession: SessionResponse = {
  merchant: {
    id: 'lumen',
    name: 'Lumen Home & Tech',
    tagline: 'Audio, smart home and everyday tech',
    initials: 'LH',
    accent: '#818cf8',
    operator: { name: 'Maya Chen', role: 'Store Operations' },
  },
  categories: [
    {
      id: 'electronics',
      label: 'Electronics',
      description: 'Audio, wearables and smart devices',
      accent: '#818cf8',
    },
    {
      id: 'home',
      label: 'Home & Living',
      description: 'Furniture, lighting and kitchen essentials',
      accent: '#2dd4bf',
    },
  ],
  features: { scheduling: true },
  meta: { generatedAt: '2027-03-10T12:00:00.000Z', degraded: [] },
};

let currentSession: SessionResponse = baseSession;

vi.mock('@/providers/AppProvider', () => ({
  useApp: () => ({ merchantId: 'lumen' }),
  useSession: () => currentSession,
}));

function mutationResponse(id: string, title: string): CampaignMutationResponse {
  return {
    campaign: {
      id,
      merchantId: 'lumen',
      title,
      description: null,
      category: 'electronics',
      discountType: 'percentage',
      discountValue: 20,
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
      <CampaignWizard mode="create" />
    </ToastProvider>,
  );
}

beforeEach(() => {
  pushMock.mockReset();
  apiFetchMock.mockReset();
  currentSession = baseSession;
});

describe('CampaignWizard', () => {
  it('blocks step 1 until the title is valid and shows inline errors', async () => {
    const user = userEvent.setup();
    renderWizard();

    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(await screen.findByText('Title must be at least 3 characters')).toBeInTheDocument();
    expect(screen.getByLabelText(/campaign title/i)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup', { name: /discount type/i })).not.toBeInTheDocument();
  });

  it('schedules a campaign in three steps with the chosen category and preset', async () => {
    const user = userEvent.setup();
    apiFetchMock.mockResolvedValue(mutationResponse('cmp-1', 'Spring Audio Sale'));
    renderWizard();

    await user.type(screen.getByLabelText(/campaign title/i), 'Spring Audio Sale');
    await user.click(screen.getByRole('radio', { name: /home & living/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    const percentageInput = screen.getByLabelText(/percentage off/i);
    expect(percentageInput).toHaveValue(15);
    await user.click(screen.getByRole('button', { name: '20%' }));
    expect(percentageInput).toHaveValue(20);
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(screen.getByRole('heading', { name: 'Review' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /schedule campaign/i }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [path, options] = apiFetchMock.mock.calls[0] as [
      string,
      { method: string; merchantId: string; body: Record<string, unknown>; idempotencyKey: string },
    ];
    expect(path).toBe('/api/v1/campaigns');
    expect(options.method).toBe('POST');
    expect(options.merchantId).toBe('lumen');
    expect(options.idempotencyKey).toMatch(/^campaign-/);
    expect(options.body).toMatchObject({
      title: 'Spring Audio Sale',
      category: 'home',
      discountType: 'percentage',
      discountValue: 20,
      intent: 'schedule',
    });
    await waitFor(() => expect(pushMock).toHaveBeenCalledWith('/campaigns/detail?id=cmp-1'));
    expect(await screen.findByText('Campaign scheduled')).toBeInTheDocument();
  });

  it('hides scheduling and saves a draft when the feature flag is off', async () => {
    currentSession = { ...baseSession, features: { scheduling: false } };
    const user = userEvent.setup();
    apiFetchMock.mockResolvedValue(mutationResponse('cmp-2', 'Dark launch draft'));
    renderWizard();

    await user.type(screen.getByLabelText(/campaign title/i), 'Dark launch draft');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));

    expect(screen.queryByRole('button', { name: /schedule campaign/i })).not.toBeInTheDocument();
    expect(screen.getByText(/scheduling is in dark launch/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /save as draft/i }));
    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [, options] = apiFetchMock.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(options.body.intent).toBe('draft');
  });

  it('converts fixed discounts from dollars to integer cents', async () => {
    const user = userEvent.setup();
    apiFetchMock.mockResolvedValue(mutationResponse('cmp-3', 'Fixed amount draft'));
    renderWizard();

    await user.type(screen.getByLabelText(/campaign title/i), 'Fixed amount draft');
    await user.click(screen.getByRole('button', { name: /continue/i }));

    await user.click(screen.getByRole('radio', { name: /fixed amount/i }));
    const amountInput = screen.getByLabelText(/amount off/i);
    await user.clear(amountInput);
    await user.type(amountInput, '10.50');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /save draft/i }));

    await waitFor(() => expect(apiFetchMock).toHaveBeenCalledTimes(1));
    const [, options] = apiFetchMock.mock.calls[0] as [string, { body: Record<string, unknown> }];
    expect(options.body).toMatchObject({
      discountType: 'fixed',
      discountValue: 1050,
      intent: 'draft',
    });
  });

  it('shows server conflicts such as overlapping campaigns without leaving the wizard', async () => {
    const user = userEvent.setup();
    apiFetchMock.mockRejectedValue(
      new ApiClientError({
        type: PROBLEM_TYPES.overlapConflict,
        title: 'Campaign overlaps another campaign',
        status: 409,
        detail: 'Overlaps with "Winter Audio Drop" in the same category.',
      }),
    );
    renderWizard();

    await user.type(screen.getByLabelText(/campaign title/i), 'Overlapping offer');
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /continue/i }));
    await user.click(screen.getByRole('button', { name: /schedule campaign/i }));

    const alerts = await screen.findAllByRole('alert');
    const banner = alerts.find((element) =>
      element.textContent?.includes('Campaign overlaps another campaign'),
    );
    expect(banner).toBeDefined();
    expect(banner).toHaveTextContent('Overlaps with "Winter Audio Drop"');
    expect(pushMock).not.toHaveBeenCalled();
  });
});
