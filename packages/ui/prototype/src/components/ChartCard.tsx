import { useId } from 'react';
import type { ChartCardData, ChartPoint, TrendDirection } from '../types';
import { formatNumber } from '../lib/format';
import { Icon } from './Icon';

export interface ChartCardProps {
  data: ChartCardData;
  /** Overrides the tabular/axis formatting; defaults to locale numbers. */
  formatValue?: (value: number) => string;
}

const trendIcon: Record<TrendDirection, 'trend-up' | 'trend-down' | 'trend-flat'> = {
  up: 'trend-up',
  down: 'trend-down',
  flat: 'trend-flat',
};

const trendWord: Record<TrendDirection, string> = {
  up: 'up',
  down: 'down',
  flat: 'unchanged',
};

function Sparkline({ points, title }: { points: ChartPoint[]; title: string }) {
  if (points.length < 2) {
    return null;
  }

  const values = points.map((point) => point.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const coords = points.map((point, index) => {
    const x = (index / (points.length - 1)) * 100;
    const y = 30 - ((point.value - min) / span) * 26;
    return { x, y };
  });
  const path = coords
    .map(({ x, y }, index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`)
    .join(' ');

  return (
    <svg
      className="sparkline"
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
    >
      <title>{title}</title>
      <path className="sparkline__area" d={`${path} L100,32 L0,32 Z`} />
      <path className="sparkline__line" d={path} />
    </svg>
  );
}

/**
 * U5 — a chart card whose trend is also available as a readable data table.
 * The SVG is decorative; the table is the accessible source of the same data.
 */
export function ChartCard({ data, formatValue = formatNumber }: ChartCardProps) {
  const headingId = useId();

  return (
    <section className="panel chart-card" aria-labelledby={headingId}>
      <div className="chart-card__head">
        <div>
          <h3 id={headingId} className="panel__title">
            {data.title}
          </h3>
          {data.subtitle ? <p className="muted">{data.subtitle}</p> : null}
        </div>
        <p className="chart-card__range">{data.timeRange}</p>
      </div>

      <div className="chart-card__current">
        <span className="chart-card__value">{data.currentValue}</span>
        <span className="delta" data-direction={data.trend.direction}>
          <Icon name={trendIcon[data.trend.direction]} size={14} />
          <span className="sr-only">{trendWord[data.trend.direction]} </span>
          <span>{data.trend.label}</span>
        </span>
      </div>

      {data.points.length > 0 ? (
        <Sparkline points={data.points} title={`${data.title} trend`} />
      ) : (
        <p className="chart-card__empty" role="status">
          No history yet — the bridge has not recorded a point for this range.
        </p>
      )}

      {data.points.length > 0 ? (
        <details className="chart-card__data" open>
          <summary>Data table ({data.points.length} points)</summary>
          <table className="data-table chart-table">
            <caption>
              {data.title} — {data.timeRange}. Tabular equivalent of the chart.
            </caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Value ({data.unit})</th>
              </tr>
            </thead>
            <tbody>
              {data.points.map((point) => (
                <tr key={point.at}>
                  <th scope="row">
                    <time dateTime={point.at}>{point.label}</time>
                  </th>
                  <td className="mono">{formatValue(point.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      ) : null}
    </section>
  );
}
