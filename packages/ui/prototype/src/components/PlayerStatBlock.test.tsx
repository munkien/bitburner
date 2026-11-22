import { describe, expect, it } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { PlayerStatBlock } from './PlayerStatBlock';
import { bn1Player } from '../mocks/bn1';

describe('PlayerStatBlock', () => {
  it('renders money, hacking level, experience, HP and multipliers with units and deltas', () => {
    render(<PlayerStatBlock data={bn1Player} />);

    expect(screen.getByRole('heading', { name: 'munkien' })).toBeInTheDocument();
    expect(screen.getByText('BitNode 1 — Source Genesis')).toBeInTheDocument();

    expect(screen.getByText('$12.4m')).toBeInTheDocument();
    expect(screen.getByText('312')).toBeInTheDocument();

    // Deltas carry direction as text as well as colour.
    const moneyDelta = screen.getByText('+$1.8m').closest('.delta');
    expect(moneyDelta).toHaveAttribute('data-direction', 'up');
    expect(moneyDelta).toHaveTextContent('up');
    expect(moneyDelta).toHaveTextContent('over last hour');

    // Experience is shown as a labelled progress element with numbers.
    expect(
      screen.getByLabelText('Hacking experience progress to next level'),
    ).toHaveAttribute('max', '2640000');
    expect(screen.getByText('2,184,530 / 2,640,000 XP')).toBeInTheDocument();

    expect(screen.getByLabelText('HP 187 of 210')).toBeInTheDocument();
    expect(screen.getByText('187 / 210 (89%)')).toBeInTheDocument();

    const multipliers = screen.getByRole('list', { name: 'Active multipliers' });
    expect(within(multipliers).getByText('×1.42')).toBeInTheDocument();
    expect(within(multipliers).getByText('Hacknet node money')).toBeInTheDocument();
    expect(within(multipliers).getByText('×1.3')).toBeInTheDocument();

    expect(screen.getByText('2d 14h 12m', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Karma -12.4', { exact: false })).toBeInTheDocument();
  });
});
