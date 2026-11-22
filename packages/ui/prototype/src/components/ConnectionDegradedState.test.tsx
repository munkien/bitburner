import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConnectionDegradedState } from './ConnectionDegradedState';
import { bn1Connection, bn1Disconnected } from '../mocks/bn1';

describe('ConnectionDegradedState', () => {
  it('is announced, names the pause and reconnect state, and refuses stale values', () => {
    render(<ConnectionDegradedState data={bn1Connection} />);

    const alert = screen.getByRole('alert');
    expect(
      within(alert).getByRole('heading', { name: 'Reconnecting to the game — live values hidden' }),
    ).toBeInTheDocument();
    expect(within(alert).getByText(/Lost the game connection at 14:02:11/)).toBeInTheDocument();
    expect(
      within(alert).getByText(/Live values are hidden while the link is down\./),
    ).toBeInTheDocument();
    expect(
      within(alert).getByText(/Last known numbers are not current, so this view does not display them\./),
    ).toBeInTheDocument();

    const paused = within(alert).getByRole('heading', { name: 'Paused until the link returns' });
    expect(paused).toBeInTheDocument();
    expect(within(alert).getByText('Hack batches and weaken/grow scheduling')).toBeInTheDocument();
    expect(within(alert).getByText('Augmentation routing')).toBeInTheDocument();
    expect(alert).toHaveTextContent(/Reconnect attempt 3 of 5 — next try in 8s\./);

    // No money/value-shaped string may appear as if current.
    expect(screen.queryByText(/\$[\d,.]+[mkbt]?/i)).not.toBeInTheDocument();
  });

  it('offers a manual retry control', async () => {
    const user = userEvent.setup();
    const onRetryNow = vi.fn();
    render(<ConnectionDegradedState data={bn1Connection} onRetryNow={onRetryNow} />);

    await user.click(screen.getByRole('button', { name: 'Retry now' }));
    expect(onRetryNow).toHaveBeenCalledTimes(1);
  });

  it('renders the terminal disconnected state with its cause', () => {
    render(<ConnectionDegradedState data={bn1Disconnected} />);

    expect(
      screen.getByRole('heading', { name: 'Game link lost — live values hidden' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/could not reach the game after five attempts/)).toBeInTheDocument();
    expect(screen.getByText('All automation modules')).toBeInTheDocument();
  });
});
