import type { KeyboardEvent } from 'react';
import type { LogLevel, LogLineData } from '../types';
import { Icon } from './Icon';

export interface LogLineProps {
  line: LogLineData;
  selected?: boolean;
  onSelect?: (id: string) => void;
}

const levelLabel: Record<LogLevel, string> = {
  debug: 'Debug',
  info: 'Info',
  warn: 'Warning',
  error: 'Error',
  audit: 'Audit',
};

const levelIcon: Record<LogLevel, 'info' | 'warning' | 'critical' | 'ok' | 'lock'> = {
  debug: 'info',
  info: 'info',
  warn: 'warning',
  error: 'critical',
  audit: 'ok',
};

/**
 * U6 — one log line. The rule and threshold that justified the action (C3) are
 * printed in the line rather than hidden behind a detail view. Lines are
 * focusable and Enter/Space selects them when a handler is supplied.
 */
export function LogLine({ line, selected = false, onSelect }: LogLineProps) {
  function handleKeyDown(event: KeyboardEvent<HTMLLIElement>) {
    if (!onSelect) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(line.id);
    }
  }

  return (
    <li
      className={`log-line${selected ? ' is-selected' : ''}`}
      data-level={line.level}
      data-selected={selected ? 'true' : undefined}
      aria-current={selected ? 'true' : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect ? () => onSelect(line.id) : undefined}
      onKeyDown={handleKeyDown}
    >
      <time className="log-line__time mono" dateTime={line.timestamp}>
        {line.timeLabel ?? line.timestamp}
      </time>

      <span className={`log-level log-level--${line.level}`}>
        <Icon name={levelIcon[line.level]} size={12} />
        {levelLabel[line.level]}
      </span>

      <span className="log-line__source mono">{line.source}</span>

      <div className="log-line__body">
        <p className="log-line__message">{line.message}</p>
        {line.rule ? (
          <p className="log-line__rule">
            <span className="log-line__rule-id mono">Rule {line.rule.id}</span>{' '}
            {line.rule.description}. Observed {line.rule.observed}; threshold {line.rule.threshold}.
          </p>
        ) : null}
      </div>
    </li>
  );
}
