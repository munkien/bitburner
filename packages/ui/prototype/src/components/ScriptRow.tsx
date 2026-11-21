import { useState } from 'react';
import type { ScriptRowData, ScriptStatus } from '../types';
import { formatRam } from '../lib/format';
import { Icon } from './Icon';

export interface ScriptRowProps {
  script: ScriptRowData;
  /** Receives the pid after the player confirms the dangerous stop action. */
  onStop?: (pid: number) => void;
}

const statusLabel: Record<ScriptStatus, string> = {
  running: 'Running',
  paused: 'Paused',
  error: 'Error',
  completed: 'Completed',
};

const statusIcon: Record<ScriptStatus, 'ok' | 'info' | 'warning' | 'lock'> = {
  running: 'ok',
  paused: 'lock',
  error: 'warning',
  completed: 'info',
};

/**
 * U3 — one script row with its live threads/RAM/ticks and an explicitly
 * dangerous stop control. Stopping is two-step and names its consequence.
 *
 * Threads, RAM, ticks and logs are suite telemetry; the Remote API does not
 * expose them (doctrine finding F7).
 */
export function ScriptRow({ script, onStop }: ScriptRowProps) {
  const [confirming, setConfirming] = useState(false);

  function confirmStop() {
    onStop?.(script.pid);
    setConfirming(false);
  }

  return (
    <li className="script-row" data-status={script.status}>
      <div className="script-row__main">
        <div className="script-row__identity">
          <span className="script-row__name mono">{script.name}</span>
          <span className="muted mono">pid {script.pid}</span>
          <span className={`state state--${script.status}`}>
            <Icon name={statusIcon[script.status]} size={13} />
            {statusLabel[script.status]}
          </span>
        </div>

        <dl className="script-row__stats">
          <div>
            <dt>Threads</dt>
            <dd className="mono">{script.threads}</dd>
          </div>
          <div>
            <dt>RAM</dt>
            <dd className="mono">{formatRam(script.ram)}</dd>
          </div>
          <div>
            <dt>Ticks</dt>
            <dd className="mono">{script.ticks}</dd>
          </div>
        </dl>

        {script.lastLog ? (
          <p className="script-row__log">
            <span className="muted">Last log: </span>
            {script.lastLog}
          </p>
        ) : null}
      </div>

      <div className="script-row__control">
        {confirming ? (
          <div className="confirm-box" role="group" aria-label={`Confirm stop ${script.name}`}>
            <p className="confirm-box__consequence">
              Stopping kills {script.threads} thread{script.threads === 1 ? '' : 's'} and frees{' '}
              {formatRam(script.ram)}. The suite will not restart it automatically.
            </p>
            <div className="confirm-box__actions">
              <button type="button" className="button button--danger" onClick={confirmStop}>
                Confirm stop
              </button>
              <button type="button" className="button" onClick={() => setConfirming(false)}>
                Cancel
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="button button--danger button--stop"
            data-dangerous="true"
            disabled={!onStop}
            aria-label={`Stop ${script.name}: kills ${script.threads} threads, frees ${formatRam(
              script.ram,
            )}`}
            onClick={() => setConfirming(true)}
          >
            <Icon name="stop" size={13} />
            Stop script
          </button>
        )}
      </div>
    </li>
  );
}
