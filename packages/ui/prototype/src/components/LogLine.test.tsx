import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { LogLine } from './LogLine';
import { bn1Logs } from '../mocks/bn1';

function renderLine(selected = false, onSelect?: (id: string) => void) {
  render(
    <ul>
      <LogLine line={bn1Logs[0]} selected={selected} onSelect={onSelect} />
    </ul>,
  );
}

describe('LogLine', () => {
  it('renders timestamp, level, source, message and the justifying rule and threshold', () => {
    renderLine();

    expect(screen.getByText('14:02:11')).toBeInTheDocument();
    expect(screen.getByText('Audit')).toBeInTheDocument();
    expect(screen.getByText('suite')).toBeInTheDocument();
    expect(screen.getByText('Bought Hacknet node 7 for $1.84m.')).toBeInTheDocument();
    expect(screen.getByText('Rule hacknet.spend')).toBeInTheDocument();
    expect(screen.getByText(/Purchase allowed only under the configured cap/)).toBeInTheDocument();
    expect(screen.getByText(/Observed \$1\.84m; threshold cap \$2\.0m\./)).toBeInTheDocument();
  });

  it('is keyboard-reachable and selects with Enter or Space', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderLine(false, onSelect);

    const line = screen.getByText('Bought Hacknet node 7 for $1.84m.').closest('li');
    expect(line).not.toBeNull();

    await user.tab();
    expect(line).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('log-1');

    await user.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('exposes selection state without relying on colour', () => {
    renderLine(true);

    const line = screen.getByText('Bought Hacknet node 7 for $1.84m.').closest('li');
    expect(line).toHaveAttribute('aria-current', 'true');
    expect(line).toHaveAttribute('data-selected', 'true');
  });
});
