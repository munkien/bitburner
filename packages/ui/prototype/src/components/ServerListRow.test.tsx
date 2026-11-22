import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ServerListRow } from './ServerListRow';
import { bn1Servers } from '../mocks/bn1';

function renderRow(serverIndex: number, onSelect?: (hostname: string) => void) {
  const server = bn1Servers[serverIndex];
  render(
    <table>
      <tbody>
        <ServerListRow server={server} selected={false} onSelect={onSelect} />
      </tbody>
    </table>,
  );
  return { server };
}

describe('ServerListRow', () => {
  it('renders hostname, admin, RAM, ports and running scripts', () => {
    const { server } = renderRow(0);

    expect(screen.getByText(server.hostname)).toBeInTheDocument();
    expect(screen.getByText('Rooted')).toBeInTheDocument();
    expect(screen.getByText('22.5 GB free')).toBeInTheDocument();
    expect(screen.getByText('/ 64 GB')).toBeInTheDocument();
    expect(screen.getByText('5 / 0')).toBeInTheDocument();
    expect(screen.getByText('4')).toBeInTheDocument();
    expect(screen.getByText('running')).toBeInTheDocument();
  });

  it('renders a no-admin row without implying access', () => {
    const { server } = renderRow(7);

    expect(screen.getByText(server.hostname)).toBeInTheDocument();
    expect(screen.getByText('No admin')).toBeInTheDocument();
    expect(screen.getByText('1 / 3')).toBeInTheDocument();
  });

  it('is keyboard-reachable and selects with Enter or Space', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    renderRow(1, onSelect);

    const row = screen.getByText('n00dles').closest('tr');
    expect(row).not.toBeNull();

    await user.tab();
    expect(row).toHaveFocus();

    await user.keyboard('{Enter}');
    expect(onSelect).toHaveBeenCalledWith('n00dles');

    await user.keyboard(' ');
    expect(onSelect).toHaveBeenCalledTimes(2);
  });
});
