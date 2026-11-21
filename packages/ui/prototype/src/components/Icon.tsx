import type { ReactElement } from 'react';

export type IconName =
  | 'ok'
  | 'warning'
  | 'critical'
  | 'info'
  | 'stop'
  | 'trend-up'
  | 'trend-down'
  | 'trend-flat'
  | 'link-off'
  | 'lock'
  | 'search';

interface IconProps {
  name: IconName;
  size?: number;
}

/**
 * Small decorative inline icons. Every use is paired with visible text, so the
 * icons are hidden from assistive technology.
 */
export function Icon({ name, size = 16 }: IconProps): ReactElement {
  const common = {
    width: size,
    height: size,
    viewBox: '0 0 16 16',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.6,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    focusable: false,
  };

  switch (name) {
    case 'ok':
      return (
        <svg {...common}>
          <path d="M3.2 8.4 6.3 11.5 12.8 4.8" />
        </svg>
      );
    case 'warning':
    case 'critical':
      return (
        <svg {...common}>
          <path d="M8 2.4 14.3 13.3H1.7L8 2.4Z" />
          <path d="M8 6.2v3.1" />
          <circle cx="8" cy="11.5" r="0.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'info':
      return (
        <svg {...common}>
          <circle cx="8" cy="8" r="6" />
          <path d="M8 7.2v4" />
          <circle cx="8" cy="4.8" r="0.4" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'stop':
      return (
        <svg {...common}>
          <rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1" />
        </svg>
      );
    case 'trend-up':
      return (
        <svg {...common}>
          <path d="M2.5 11.5 6.2 7.8l2.6 2.6 4.7-5.2" />
          <path d="M10.3 5.2h3.2v3.2" />
        </svg>
      );
    case 'trend-down':
      return (
        <svg {...common}>
          <path d="M2.5 4.5 6.2 8.2l2.6-2.6 4.7 5.2" />
          <path d="M10.3 10.8h3.2V7.6" />
        </svg>
      );
    case 'trend-flat':
      return (
        <svg {...common}>
          <path d="M2.5 8h11" />
          <path d="M10.3 5.5 12.8 8l-2.5 2.5" />
        </svg>
      );
    case 'link-off':
      return (
        <svg {...common}>
          <path d="M6.2 9.8 4.7 11.3a2.7 2.7 0 0 1-3.8-3.8l1.5-1.5" />
          <path d="M9.8 6.2l1.5-1.5a2.7 2.7 0 0 1 3.8 3.8l-1.5 1.5" />
          <path d="M2.2 2.2 13.8 13.8" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="3.4" y="7.2" width="9.2" height="6.4" rx="1" />
          <path d="M5.6 7.2V5.4a2.4 2.4 0 0 1 4.8 0v1.8" />
        </svg>
      );
    case 'search':
      return (
        <svg {...common}>
          <circle cx="7" cy="7" r="4" />
          <path d="M10.1 10.1 13.5 13.5" />
        </svg>
      );
    default:
      return <svg {...common} />;
  }
}
