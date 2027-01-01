import { describe, expect, it, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { AboutModal } from './AboutModal';

describe('AboutModal', () => {
  it('renders nothing when closed', () => {
    const { container } = render(<AboutModal open={false} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('explains the demo and closes when clicking anywhere inside the dialog', () => {
    const onClose = vi.fn();
    render(<AboutModal open onClose={onClose} />);

    expect(screen.getByRole('dialog', { name: /session studio/i })).toBeInTheDocument();
    expect(screen.getByText(/self-service portal for training providers/i)).toBeInTheDocument();
    expect(screen.getByText(/Synthetic data only/i)).toBeInTheDocument();

    fireEvent.click(screen.getByText(/self-service portal for training providers/i));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes when clicking the backdrop or pressing Escape', () => {
    const onClose = vi.fn();
    render(<AboutModal open onClose={onClose} />);

    fireEvent.click(screen.getByTestId('about-modal'));
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
