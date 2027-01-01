import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { STATUS_LABELS } from '@mcp/shared';
import { CategoryChip, DiscountChip, StatusBadge } from './Badge';

describe('StatusBadge', () => {
  it('renders the human label for every status', () => {
    for (const [status, label] of Object.entries(STATUS_LABELS)) {
      const { unmount } = render(<StatusBadge status={status as keyof typeof STATUS_LABELS} />);
      expect(screen.getByText(label)).toBeInTheDocument();
      unmount();
    }
  });
});

describe('CategoryChip and DiscountChip', () => {
  it('renders category labels and discount text', () => {
    render(
      <div>
        <CategoryChip
          category={{ id: 'home', label: 'Home & Living', description: 'x', accent: '#2dd4bf' }}
        />
        <DiscountChip type="percentage" value={20} />
        <DiscountChip type="fixed" value={1000} />
      </div>,
    );
    expect(screen.getByText('Home & Living')).toBeInTheDocument();
    expect(screen.getByText('20% off')).toBeInTheDocument();
    expect(screen.getByText('$10.00 off')).toBeInTheDocument();
  });
});
