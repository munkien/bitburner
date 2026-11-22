import { useId } from 'react';
import type { SystemDashboardData, SystemHealth } from '../types';
import { Icon } from './Icon';

export interface SystemDashboardHeaderProps {
  data: SystemDashboardData;
  onTogglePause?: () => void;
}

const healthIcon: Record<SystemHealth, 'ok' | 'warning' | 'critical' | 'info' | 'lock'> = {
  healthy: 'ok',
  degraded: 'warning',
  failed: 'critical',
  idle: 'info',
  paused: 'lock',
};

/**
 * U4 — the header of one automated-system dashboard. Status always carries a
 * plain-language label and icon in addition to its colour, and the headline
 * metric is always paired with the threshold it is compared against.
 */
export function SystemDashboardHeader({ data, onTogglePause }: SystemDashboardHeaderProps) {
  const headingId = useId();

  return (
    <section
      className="panel system-header"
      data-status={data.status}
      aria-labelledby={headingId}
    >
      <div className="system-header__top">
        <div>
          <p className="eyebrow">{data.phase}</p>
          <h3 id={headingId} className="panel__title">
            {data.systemName}
          </h3>
          {data.description ? <p className="muted">{data.description}</p> : null}
        </div>
        <p className={`status-badge status-badge--${data.status}`}>
          <Icon name={healthIcon[data.status]} size={14} />
          <span>{data.statusLabel}</span>
        </p>
      </div>

      <dl className="system-header__facts">
        <div>
          <dt>{data.metric.label}</dt>
          <dd>
            <span className="system-header__metric">{data.metric.value}</span>
            {data.metric.unit ? <span className="muted"> {data.metric.unit}</span> : null}
          </dd>
        </div>
        <div>
          <dt>{data.threshold.label}</dt>
          <dd>
            <span className="mono">{data.threshold.value}</span>
            <span className="muted"> ({data.threshold.relation})</span>
          </dd>
        </div>
      </dl>

      {onTogglePause ? (
        <div className="system-header__actions">
          <button type="button" className="button" onClick={onTogglePause}>
            {data.paused ? 'Resume system' : 'Pause system'}
          </button>
          <span className="muted">Runtime control — no suite restart.</span>
        </div>
      ) : null}
    </section>
  );
}
