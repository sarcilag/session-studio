import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { STATUS_LABELS } from '@mcp/shared';
import { CapacityChip, StatusBadge, TrackChip } from './Badge';

describe('StatusBadge', () => {
  it('renders the human label for every status', () => {
    for (const [status, label] of Object.entries(STATUS_LABELS)) {
      const { unmount } = render(<StatusBadge status={status as keyof typeof STATUS_LABELS} />);
      expect(screen.getByText(label)).toBeInTheDocument();
      unmount();
    }
  });
});

describe('TrackChip and CapacityChip', () => {
  it('renders track labels and seat capacity text', () => {
    render(
      <div>
        <TrackChip
          track={{ id: 'data', label: 'Data & AI', description: 'x', accent: '#818cf8' }}
        />
        <CapacityChip capacity={25} />
        <CapacityChip capacity={1} />
      </div>,
    );
    expect(screen.getByText('Data & AI')).toBeInTheDocument();
    expect(screen.getByText('25 seats')).toBeInTheDocument();
    expect(screen.getByText('1 seat')).toBeInTheDocument();
  });
});
