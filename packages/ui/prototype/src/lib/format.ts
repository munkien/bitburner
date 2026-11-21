/** Display formatting shared by the gallery mocks and charts. */

const compactTiers: Array<{ threshold: number; suffix: string }> = [
  { threshold: 1e12, suffix: 't' },
  { threshold: 1e9, suffix: 'b' },
  { threshold: 1e6, suffix: 'm' },
  { threshold: 1e3, suffix: 'k' },
];

function trimNumber(value: number, digits: number): string {
  const rounded = value.toFixed(digits);
  return rounded.replace(/\.0+$|(\.\d*?)0+$/, '$1');
}

/** Bitburner-style compact money, e.g. $12.4m. */
export function formatMoneyCompact(value: number): string {
  const sign = value < 0 ? '-' : '';
  const absolute = Math.abs(value);

  for (const tier of compactTiers) {
    if (absolute >= tier.threshold) {
      return `${sign}$${trimNumber(absolute / tier.threshold, 2)}${tier.suffix}`;
    }
  }

  return `${sign}$${Math.round(absolute).toLocaleString('en-US')}`;
}

export function formatNumber(value: number): string {
  return value.toLocaleString('en-US');
}

export function formatRam(gigabytes: number): string {
  return `${trimNumber(gigabytes, 1)} GB`;
}

export function formatPercent(value: number, digits = 1): string {
  return `${trimNumber(value, digits)}%`;
}

export function formatMultiplier(value: number): string {
  return `×${trimNumber(value, 2)}`;
}
