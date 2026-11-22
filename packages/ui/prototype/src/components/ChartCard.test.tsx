import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ChartCard } from './ChartCard';
import { bn1EmptyChart, bn1MoneyChart } from '../mocks/bn1';
import { formatMoneyCompact } from '../lib/format';

describe('ChartCard', () => {
  it('renders title, current value, trend and time range', () => {
    render(<ChartCard data={bn1MoneyChart} formatValue={formatMoneyCompact} />);

    expect(screen.getByRole('heading', { name: 'Money' })).toBeInTheDocument();
    expect(screen.getByText('$12.4m', { selector: '.chart-card__value' })).toBeInTheDocument();
    expect(screen.getByText('up 113.1% over 7 days')).toBeInTheDocument();
    expect(screen.getByText('Last 7 days — one point per day')).toBeInTheDocument();
  });

  it('provides a readable tabular equivalent and hides the decorative SVG', () => {
    const { container } = render(
      <ChartCard data={bn1MoneyChart} formatValue={formatMoneyCompact} />,
    );

    const svg = container.querySelector('svg');
    expect(svg).not.toBeNull();
    expect(svg).toHaveAttribute('aria-hidden', 'true');

    const table = screen.getByRole('table', {
      name: /Money — Last 7 days — one point per day/,
    });
    expect(within(table).getByText('Nov 15')).toBeInTheDocument();
    expect(within(table).getByText('$5.82m')).toBeInTheDocument();
    expect(within(table).getByText('$12.4m')).toBeInTheDocument();
    expect(within(table).getAllByRole('row')).toHaveLength(8);

    const details = screen.getByText(/Data table \(7 points\)/).closest('details');
    expect(details).toHaveAttribute('open');
  });

  it('renders an explicit empty state when no history exists', () => {
    render(<ChartCard data={bn1EmptyChart} formatValue={formatMoneyCompact} />);

    expect(
      screen.getByText(/No history yet — the bridge has not recorded a point for this range\./),
    ).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});
