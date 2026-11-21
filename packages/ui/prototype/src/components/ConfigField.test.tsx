import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ConfigField } from './ConfigField';
import { bn1ConfigFields } from '../mocks/bn1';

const spendField = bn1ConfigFields[0];

function Harness({
  onApply,
  appliedAt,
}: {
  onApply?: (value: string) => void;
  appliedAt?: string;
}) {
  const [value, setValue] = useState(spendField.value);
  return (
    <ConfigField
      id={spendField.id}
      label={spendField.label}
      description={spendField.description}
      unit={spendField.unit}
      inputType={spendField.inputType}
      value={value}
      onChange={setValue}
      onApply={onApply}
      appliedAt={appliedAt}
    />
  );
}

function InvalidHarness() {
  const [value, setValue] = useState('15');
  return (
    <ConfigField
      id="min-hp"
      label="Minimum HP for hack batches"
      description="Hack batches pause when HP drops below this percentage."
      unit="%"
      inputType="number"
      min={0}
      max={100}
      value={value}
      onChange={setValue}
      validation={{ state: 'invalid', message: 'Must be at least 25%.' }}
      onApply={() => undefined}
    />
  );
}

describe('ConfigField', () => {
  it('renders label, current value, unit and hot-apply affordance', () => {
    render(<Harness onApply={() => undefined} />);

    const input = screen.getByLabelText('Hacknet spend cap (USD)');
    expect(input).toHaveValue(2000000);
    expect(input).toHaveAttribute('type', 'number');
    expect(screen.getByText(/Applies to the running suite — no restart\./)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply now (hot)' })).toBeEnabled();
  });

  it('applies the current value hot and confirms without a restart', async () => {
    const user = userEvent.setup();
    const onApply = vi.fn();
    render(<Harness onApply={onApply} appliedAt="14:01:02" />);

    const input = screen.getByLabelText('Hacknet spend cap (USD)');
    await user.clear(input);
    await user.type(input, '2500000');

    await user.click(screen.getByRole('button', { name: 'Apply now (hot)' }));
    expect(onApply).toHaveBeenCalledWith('2500000');
    expect(screen.getByRole('status')).toHaveTextContent(
      'Applied at 14:01:02 — no restart required.',
    );
  });

  it('blocks apply and announces the error when validation fails', () => {
    render(<InvalidHarness />);

    const input = screen.getByLabelText('Minimum HP for hack batches (%)');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent('Must be at least 25%.');
    expect(screen.getByRole('button', { name: 'Apply now (hot)' })).toBeDisabled();

    const describedBy = input.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    const error = screen.getByRole('alert');
    expect(describedBy?.split(' ')).toContain(error.getAttribute('id'));
    expect(error).toHaveTextContent('Must be at least 25%.');
  });
});
