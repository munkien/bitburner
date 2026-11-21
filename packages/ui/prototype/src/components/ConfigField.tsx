import { useId } from 'react';
import type { ConfigValidation } from '../types';

export interface ConfigFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  description?: string;
  unit?: string;
  inputType?: 'text' | 'number';
  min?: number;
  max?: number;
  step?: number;
  validation?: ConfigValidation;
  /** Enables the hot-apply control; settings apply without a suite restart. */
  onApply?: (value: string) => void;
  applyPending?: boolean;
  /** When set, a successful hot apply is confirmed with this timestamp. */
  appliedAt?: string;
}

/**
 * U8 — a validated config field with an explicit hot-apply affordance.
 * Invalid values cannot be applied and the error is announced.
 */
export function ConfigField({
  id,
  label,
  value,
  onChange,
  description,
  unit,
  inputType = 'text',
  min,
  max,
  step,
  validation,
  onApply,
  applyPending = false,
  appliedAt,
}: ConfigFieldProps) {
  const helpId = useId();
  const errorId = useId();
  const invalid = validation?.state === 'invalid';
  const describedBy =
    [description ? helpId : null, invalid ? errorId : null].filter(Boolean).join(' ') || undefined;

  return (
    <div className={`config-field${invalid ? ' config-field--invalid' : ''}`} data-state={validation?.state}>
      <label className="config-field__label" htmlFor={id}>
        {label}
        {unit ? <span className="config-field__unit"> ({unit})</span> : null}
      </label>

      {description ? (
        <p id={helpId} className="config-field__description">
          {description}
        </p>
      ) : null}

      <div className="config-field__controls">
        <input
          id={id}
          className="input mono"
          type={inputType}
          inputMode={inputType === 'number' ? 'decimal' : undefined}
          value={value}
          min={min}
          max={max}
          step={step}
          aria-invalid={invalid}
          aria-describedby={describedBy}
          onChange={(event) => onChange(event.target.value)}
        />
        {unit ? (
          <span className="config-field__suffix" aria-hidden="true">
            {unit}
          </span>
        ) : null}

        <button
          type="button"
          className="button button--apply"
          disabled={!onApply || invalid || applyPending}
          onClick={() => onApply?.(value)}
        >
          {applyPending ? 'Applying…' : 'Apply now (hot)'}
        </button>
      </div>

      <p className="config-field__hot muted">Applies to the running suite — no restart.</p>

      {invalid && validation?.message ? (
        <p id={errorId} className="config-field__error" role="alert">
          {validation.message}
        </p>
      ) : null}

      {appliedAt && !invalid ? (
        <p className="config-field__applied" role="status">
          Applied at {appliedAt} — no restart required.
        </p>
      ) : null}

      {validation?.state === 'pending' ? (
        <p className="config-field__pending muted" role="status">
          Validating…
        </p>
      ) : null}
    </div>
  );
}
