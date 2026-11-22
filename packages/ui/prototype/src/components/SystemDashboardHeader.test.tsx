import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SystemDashboardHeader } from './SystemDashboardHeader';
import { bn1DegradedSystemHeader, bn1HacknetHeader } from '../mocks/bn1';

describe('SystemDashboardHeader', () => {
  it('renders the system, phase, status label, metric and compared threshold', () => {
    render(<SystemDashboardHeader data={bn1HacknetHeader} />);

    expect(screen.getByRole('heading', { name: 'Hacknet' })).toBeInTheDocument();
    expect(screen.getByText('Phase 2 — node expansion')).toBeInTheDocument();
    expect(screen.getByText('Healthy — spend within cap')).toBeInTheDocument();
    expect(screen.getByText('Nodes online')).toBeInTheDocument();
    expect(screen.getByText('7')).toBeInTheDocument();
    expect(screen.getByText('of 8 target')).toBeInTheDocument();
    expect(screen.getByText('Spend cap')).toBeInTheDocument();
    expect(screen.getByText('$2.0m')).toBeInTheDocument();
    expect(screen.getByText('(at most)')).toBeInTheDocument();
  });

  it('does not rely on colour for degraded status', () => {
    render(<SystemDashboardHeader data={bn1DegradedSystemHeader} />);

    expect(screen.getByText('Degraded — reserve floor breached')).toBeInTheDocument();
    expect(screen.getByText('$1.8m')).toBeInTheDocument();
    expect(screen.getByText('Reserve floor')).toBeInTheDocument();
    expect(screen.getByText('(at least)')).toBeInTheDocument();
  });

  it('offers runtime pause/resume control when wired', async () => {
    const user = userEvent.setup();
    const onTogglePause = vi.fn();
    const { rerender } = render(
      <SystemDashboardHeader data={bn1HacknetHeader} onTogglePause={onTogglePause} />,
    );

    await user.click(screen.getByRole('button', { name: 'Pause system' }));
    expect(onTogglePause).toHaveBeenCalledTimes(1);

    rerender(
      <SystemDashboardHeader
        data={{ ...bn1HacknetHeader, paused: true }}
        onTogglePause={onTogglePause}
      />,
    );
    expect(screen.getByRole('button', { name: 'Resume system' })).toBeInTheDocument();
  });
});
