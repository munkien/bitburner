import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { EmptyState } from './EmptyState';

describe('EmptyState', () => {
  it('explains what would appear and why it is empty', () => {
    render(
      <EmptyState
        title="No coding contracts on the network"
        description="Contracts appear here when a rooted server hosts one. The last sweep found none."
        hint="Run scan-analyze, or wait for the next sweep."
      />,
    );

    expect(
      screen.getByRole('heading', { name: 'No coding contracts on the network' }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Contracts appear here when a rooted server hosts one/)).toBeInTheDocument();
    expect(screen.getByText(/Run scan-analyze/)).toBeInTheDocument();
  });

  it('offers an optional next action', async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <EmptyState
        title="No data yet"
        description="A point appears after the first bridge poll."
        action={{ label: 'Poll now', onClick }}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Poll now' }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
