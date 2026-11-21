import { useId } from 'react';
import type { PlayerMultiplier, PlayerStat, PlayerStatBlockData, StatDelta } from '../types';
import { formatMultiplier, formatNumber, formatPercent } from '../lib/format';
import { Icon } from './Icon';

export interface PlayerStatBlockProps {
  data: PlayerStatBlockData;
  className?: string;
}

const directionWord: Record<StatDelta['direction'], string> = {
  up: 'up',
  down: 'down',
  flat: 'unchanged',
};

const directionIcon: Record<StatDelta['direction'], 'trend-up' | 'trend-down' | 'trend-flat'> = {
  up: 'trend-up',
  down: 'trend-down',
  flat: 'trend-flat',
};

function Delta({ delta }: { delta: StatDelta }) {
  return (
    <span
      className="delta"
      data-direction={delta.direction}
      data-sentiment={delta.sentiment ?? 'neutral'}
    >
      <Icon name={directionIcon[delta.direction]} size={13} />
      <span className="sr-only">{directionWord[delta.direction]} </span>
      <span className="delta__value">{delta.value}</span>
      <span className="delta__timeframe"> over {delta.timeframe}</span>
    </span>
  );
}

function StatCell({ stat }: { stat: PlayerStat }) {
  return (
    <div className="stat-cell">
      <dt>{stat.label}</dt>
      <dd>
        <span className="stat-cell__value">{stat.value}</span>
        {stat.unit ? <span className="stat-cell__unit"> {stat.unit}</span> : null}
        {stat.delta ? <Delta delta={stat.delta} /> : null}
      </dd>
    </div>
  );
}

function MultiplierItem({ multiplier }: { multiplier: PlayerMultiplier }) {
  return (
    <li className="multiplier">
      <span className="multiplier__value">{formatMultiplier(multiplier.value)}</span>
      <span className="multiplier__label">{multiplier.label}</span>
    </li>
  );
}

/** U1 — player money, hacking level, experience progress and active multipliers. */
export function PlayerStatBlock({ data, className }: PlayerStatBlockProps) {
  const headingId = useId();
  const hpPercent = data.hp.max > 0 ? (data.hp.current / data.hp.max) * 100 : 0;
  const expPercent =
    data.experience.nextLevelAt > 0
      ? (data.experience.current / data.experience.nextLevelAt) * 100
      : 0;

  return (
    <section
      className={`panel player-stat-block${className ? ` ${className}` : ''}`}
      aria-labelledby={headingId}
    >
      <header className="player-stat-block__header">
        <div>
          <p className="eyebrow">{data.bitnodeLabel}</p>
          <h3 id={headingId} className="panel__title">
            {data.playerName}
          </h3>
        </div>
        <p className="player-stat-block__meta">
          <span>Playtime {data.playtime}</span>
          {data.karma !== undefined ? (
            <span>
              {' · '}Karma {data.karma}
            </span>
          ) : null}
        </p>
      </header>

      <div className="meter-row">
        <span className="meter-row__label">HP</span>
        <progress
          className="meter"
          value={data.hp.current}
          max={data.hp.max}
          aria-label={`HP ${data.hp.current} of ${data.hp.max}`}
        />
        <span className="meter-row__value">
          {data.hp.current} / {data.hp.max} ({formatPercent(hpPercent, 0)})
        </span>
      </div>

      <dl className="stat-grid">
        <StatCell stat={data.money} />
        <StatCell stat={data.hackingLevel} />
      </dl>

      <div className="meter-row meter-row--stacked">
        <div className="meter-row__top">
          <span className="meter-row__label">Hacking experience</span>
          <span className="meter-row__value">
            {formatNumber(data.experience.current)} / {formatNumber(data.experience.nextLevelAt)} XP
          </span>
        </div>
        <progress
          className="meter"
          value={data.experience.current}
          max={data.experience.nextLevelAt}
          aria-label="Hacking experience progress to next level"
        />
        <span className="meter-row__caption">
          {formatPercent(expPercent, 1)} of the way to the next level
        </span>
      </div>

      <div className="multipliers">
        <h4 className="subhead">Active multipliers</h4>
        <ul className="multiplier-list" aria-label="Active multipliers">
          {data.multipliers.map((multiplier) => (
            <MultiplierItem key={multiplier.id} multiplier={multiplier} />
          ))}
        </ul>
      </div>
    </section>
  );
}
