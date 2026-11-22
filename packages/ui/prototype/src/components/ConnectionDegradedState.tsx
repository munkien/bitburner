import { useId } from 'react';
import type { ConnectionDegradedData, ConnectionStatus } from '../types';
import { Icon } from './Icon';

export interface ConnectionDegradedStateProps {
  data: ConnectionDegradedData;
  onRetryNow?: () => void;
}

const statusHeading: Record<ConnectionStatus, string> = {
  degraded: 'Game link degraded — live values hidden',
  reconnecting: 'Reconnecting to the game — live values hidden',
  disconnected: 'Game link lost — live values hidden',
};

/**
 * U7 — the connection-degraded state. It deliberately has no numeric value
 * props: when the bridge cannot see the game there is nothing current to show,
 * so the view refuses to render last-known numbers as if they were live.
 */
export function ConnectionDegradedState({ data, onRetryNow }: ConnectionDegradedStateProps) {
  const headingId = useId();
  const descriptionId = useId();

  return (
    <section
      className="connection-degraded"
      data-status={data.status}
      role="alert"
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
    >
      <div className="connection-degraded__icon">
        <Icon name="link-off" size={20} />
      </div>

      <div className="connection-degraded__body">
        <p className="eyebrow">Connection · {data.status}</p>
        <h3 id={headingId} className="connection-degraded__title">
          {statusHeading[data.status]}
        </h3>
        <p id={descriptionId} className="connection-degraded__reason">
          {data.reason}
        </p>

        <p className="connection-degraded__guard">
          Live values are hidden while the link is down. Last known numbers are not current, so
          this view does not display them.
        </p>

        <p className="connection-degraded__updated muted">
          Last successful update:{' '}
          <time dateTime={data.lastUpdateAt}>{data.lastUpdateLabel ?? data.lastUpdateAt}</time>
        </p>

        <div className="connection-degraded__paused">
          <h4 className="subhead">Paused until the link returns</h4>
          <ul className="connection-degraded__list">
            {data.paused.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>

        <p className="connection-degraded__reconnect">
          Reconnect attempt <strong>{data.reconnect.attempt}</strong> of{' '}
          <strong>{data.reconnect.maxAttempts}</strong> — next try in{' '}
          <strong>{data.reconnect.nextRetryInSeconds}s</strong>.
        </p>
      </div>

      {onRetryNow ? (
        <div className="connection-degraded__actions">
          <button type="button" className="button" onClick={onRetryNow}>
            Retry now
          </button>
        </div>
      ) : null}
    </section>
  );
}
