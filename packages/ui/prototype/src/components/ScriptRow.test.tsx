import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ScriptRow } from './ScriptRow';
import { bn1Scripts } from '../mocks/bn1';

function renderScript(onStop?: (pid: number) => void) {
  const script = bn1Scripts[0];
  render(
    <ul>
      <ScriptRow script={script} onStop={onStop} />
    </ul>,
  );
  return { script };
}

describe('ScriptRow', () => {
  it('renders threads, RAM, ticks, status and the last log', () => {
    renderScript();

    expect(screen.getByText('auto-hack.js')).toBeInTheDocument();
    expect(screen.getByText('Threads')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('3.5 GB')).toBeInTheDocument();
    expect(screen.getByText('318')).toBeInTheDocument();
    expect(screen.getByText('Running')).toBeInTheDocument();
    expect(screen.getByText(/Hack n00dles/)).toBeInTheDocument();
  });

  it('makes the stop control visibly dangerous and names its consequence', async () => {
    const user = userEvent.setup();
    const onStop = vi.fn();
    renderScript(onStop);

    const stop = screen.getByRole('button', {
      name: 'Stop auto-hack.js: kills 2 threads, frees 3.5 GB',
    });
    expect(stop).toHaveAttribute('data-dangerous', 'true');
    expect(stop).toHaveClass('button--danger');

    await user.click(stop);
    expect(screen.getByRole('group', { name: 'Confirm stop auto-hack.js' })).toBeInTheDocument();
    expect(screen.getByText(/Stopping kills 2 threads and frees 3.5 GB/)).toBeInTheDocument();
    expect(screen.getByText(/will not restart it automatically/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm stop' }));
    expect(onStop).toHaveBeenCalledWith(1042);
    expect(screen.queryByRole('group', { name: 'Confirm stop auto-hack.js' })).not.toBeInTheDocument();
  });

  it('does not stop when the confirmation is cancelled', async () => {
    const user = userEvent.setup();
    const onStop = vi.fn();
    renderScript(onStop);

    await user.click(screen.getByRole('button', { name: /Stop auto-hack\.js/ }));
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onStop).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Stop auto-hack\.js/ })).toBeInTheDocument();
  });
});
