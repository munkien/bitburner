import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AlertBanner } from './AlertBanner';
import { bn1Alerts } from '../mocks/bn1';

describe('AlertBanner', () => {
  it('announces the alert and prints severity, trigger threshold and time', () => {
    render(<AlertBanner alert={bn1Alerts[0]} />);

    const alert = screen.getByRole('alert');
    expect(within(alert).getByText('Critical')).toBeInTheDocument();
    expect(within(alert).getByRole('heading', { name: 'HP below the hack-batch floor' })).toBeInTheDocument();
    expect(within(alert).getByText(/Hack batches are paused/)).toBeInTheDocument();
    expect(
      within(alert).getByText('HP 14% — threshold: must stay at least 25%'),
    ).toBeInTheDocument();
    expect(within(alert).getByText(/Triggered at/)).toBeInTheDocument();
  });

  it('dismisses by id through a real, named button', async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    render(<AlertBanner alert={bn1Alerts[0]} onDismiss={onDismiss} />);

    await user.click(
      screen.getByRole('button', { name: 'Dismiss alert: HP below the hack-batch floor' }),
    );
    expect(onDismiss).toHaveBeenCalledWith('alert-hp');
  });

  it('renders an optional action and lower severities as words', async () => {
    const user = userEvent.setup();
    const onAction = vi.fn();
    const { unmount } = render(<AlertBanner alert={bn1Alerts[0]} onAction={onAction} />);

    await user.click(screen.getByRole('button', { name: 'Open script manager' }));
    expect(onAction).toHaveBeenCalledWith('alert-hp');
    unmount();

    render(<AlertBanner alert={bn1Alerts[1]} />);
    const warning = screen.getByRole('alert');
    expect(within(warning).getByText('Warning')).toBeInTheDocument();
    expect(within(warning).getByText(/Planned spend \$2\.1m/)).toBeInTheDocument();

    render(<AlertBanner alert={bn1Alerts[2]} />);
    expect(screen.getAllByRole('alert')[1]).toHaveTextContent('Info');
    expect(screen.getByText(/Outage 12 s/)).toBeInTheDocument();
  });
});
