import { useId } from 'react';
import type { AlertData, AlertSeverity } from '../types';
import { Icon } from './Icon';

export interface AlertBannerProps {
  alert: AlertData;
  onDismiss?: (id: string) => void;
  onAction?: (id: string) => void;
}

const severityLabel: Record<AlertSeverity, string> = {
  critical: 'Critical',
  warning: 'Warning',
  info: 'Info',
};

const severityIcon: Record<AlertSeverity, 'critical' | 'warning' | 'info'> = {
  critical: 'critical',
  warning: 'warning',
  info: 'info',
};

/**
 * U7 — an alert that cannot become colour-only: severity is always a word and
 * an icon, and the triggering threshold is always printed.
 *
 * role="alert" makes the banner announced when it appears; the dismiss control
 * is a real button, not a decorative glyph.
 */
export function AlertBanner({ alert, onDismiss, onAction }: AlertBannerProps) {
  const titleId = useId();
  const messageId = useId();

  return (
    <section
      className={`alert-banner alert-banner--${alert.severity}`}
      data-severity={alert.severity}
      role="alert"
      aria-labelledby={titleId}
      aria-describedby={messageId}
    >
      <div className="alert-banner__icon">
        <Icon name={severityIcon[alert.severity]} size={18} />
      </div>

      <div className="alert-banner__content">
        <p className="alert-banner__severity">{severityLabel[alert.severity]}</p>
        <h3 id={titleId} className="alert-banner__title">
          {alert.title}
        </h3>
        <p id={messageId} className="alert-banner__message">
          {alert.message}
        </p>
        <p className="alert-banner__threshold">
          <span className="muted">Trigger: </span>
          {alert.threshold}
        </p>
        <p className="alert-banner__time muted">
          Triggered at{' '}
          <time dateTime={alert.triggeredAt}>{alert.triggeredAtLabel ?? alert.triggeredAt}</time>
        </p>
      </div>

      <div className="alert-banner__actions">
        {alert.action && onAction ? (
          <button
            type="button"
            className="button"
            onClick={() => onAction(alert.id)}
          >
            {alert.action.label}
          </button>
        ) : null}
        {onDismiss ? (
          <button
            type="button"
            className="button button--quiet"
            aria-label={`Dismiss alert: ${alert.title}`}
            onClick={() => onDismiss(alert.id)}
          >
            Dismiss
          </button>
        ) : null}
      </div>
    </section>
  );
}
