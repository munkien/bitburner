import { useId } from 'react';
import { Icon } from './Icon';

export interface EmptyStateProps {
  title: string;
  /** What would appear here, and why it is empty right now. */
  description: string;
  hint?: string;
  action?: { label: string; onClick: () => void };
  className?: string;
}

/** An empty region that explains itself instead of rendering a blank panel. */
export function EmptyState({
  title,
  description,
  hint,
  action,
  className,
}: EmptyStateProps) {
  const headingId = useId();

  return (
    <section
      className={`empty-state${className ? ` ${className}` : ''}`}
      aria-labelledby={headingId}
    >
      <div className="empty-state__icon">
        <Icon name="search" size={20} />
      </div>
      <div className="empty-state__body">
        <h3 id={headingId} className="empty-state__title">
          {title}
        </h3>
        <p className="empty-state__description">{description}</p>
        {hint ? <p className="empty-state__hint muted">{hint}</p> : null}
      </div>
      {action ? (
        <button type="button" className="button" onClick={action.onClick}>
          {action.label}
        </button>
      ) : null}
    </section>
  );
}
