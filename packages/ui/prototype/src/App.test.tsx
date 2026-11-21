import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from './App';

const sectionTitles = [
  'Player stat block',
  'Server list row',
  'Script row',
  'System dashboard header',
  'Chart card',
  'Log line',
  'Alert banner',
  'Config field',
  'Empty state',
  'Connection degraded state',
];

describe('component gallery', () => {
  it('renders every required component section with mock data', () => {
    render(<App />);

    expect(screen.getByRole('heading', { level: 1, name: 'Component gallery' })).toBeInTheDocument();
    expect(screen.getByText(/Local only · no account · no outbound requests/)).toBeInTheDocument();

    for (const title of sectionTitles) {
      expect(screen.getByRole('heading', { level: 2, name: title })).toBeInTheDocument();
    }

    expect(screen.getAllByText('$12.4m').length).toBeGreaterThan(0);
    expect(screen.getByText('auto-hack.js')).toBeInTheDocument();
    expect(screen.getAllByRole('alert').length).toBeGreaterThan(0);
    expect(screen.getByText(/No coding contracts on the network/)).toBeInTheDocument();
  });

  it('demonstrates the theme token swap', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole('button', { name: 'Use high-contrast theme' }));

    expect(screen.getByRole('button', { name: 'Use dark theme' })).toBeInTheDocument();
    expect(document.querySelector('.app')).toHaveAttribute('data-theme', 'high-contrast');
  });

  it('selects a server row in the gallery', async () => {
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByText('foodnstuff'));

    expect(screen.getByText('Selected server:', { exact: false })).toHaveTextContent(
      'Selected server: foodnstuff',
    );
  });
});
