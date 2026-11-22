/**
 * Shared view-model types for the prototype components.
 *
 * These describe what a component *renders*. They intentionally do not encode
 * a bridge wire format — no bridge API exists yet and none is guessed here.
 * The README maps each field to the data source it will eventually need.
 */

export type Direction = 'up' | 'down' | 'flat';
export type Sentiment = 'good' | 'bad' | 'neutral';

/** A value change. Direction is always rendered as text/icon, never colour alone. */
export interface StatDelta {
  /** Display value, e.g. "+$1.8m" or "+4". */
  value: string;
  direction: Direction;
  /** Human timeframe, e.g. "last hour". */
  timeframe: string;
  sentiment?: Sentiment;
}

export interface PlayerStat {
  label: string;
  /** Pre-formatted display value, e.g. "$12.4m". */
  value: string;
  unit?: string;
  delta?: StatDelta;
}

export interface PlayerMultiplier {
  id: string;
  label: string;
  value: number;
}

export interface PlayerStatBlockData {
  playerName: string;
  bitnodeLabel: string;
  hp: { current: number; max: number };
  playtime: string;
  karma?: number;
  money: PlayerStat;
  hackingLevel: PlayerStat;
  experience: { current: number; nextLevelAt: number };
  multipliers: PlayerMultiplier[];
}

/** U2 row. RAM, ports and running scripts are telemetry fields (doctrine F7). */
export interface ServerRowData {
  hostname: string;
  hasAdminRights: boolean;
  purchasedByPlayer?: boolean;
  maxRam: number;
  usedRam: number;
  openPorts: number;
  requiredPorts: number;
  runningScripts: number;
}

export type ScriptStatus = 'running' | 'paused' | 'error' | 'completed';

/** U3 row. Threads/RAM/ticks and logs come from suite telemetry (doctrine F7). */
export interface ScriptRowData {
  pid: number;
  name: string;
  threads: number;
  /** Total RAM held by the script, in GB. */
  ram: number;
  ticks: number;
  status: ScriptStatus;
  lastLog?: string;
}

export type SystemHealth = 'healthy' | 'degraded' | 'failed' | 'idle' | 'paused';

export interface SystemMetric {
  label: string;
  value: string;
  unit?: string;
}

export interface SystemThreshold {
  label: string;
  value: string;
  relation: 'at least' | 'at most';
}

export interface SystemDashboardData {
  systemName: string;
  description?: string;
  phase: string;
  status: SystemHealth;
  /** Plain-language status, so colour is never the only carrier. */
  statusLabel: string;
  metric: SystemMetric;
  threshold: SystemThreshold;
  paused?: boolean;
}

export type TrendDirection = 'up' | 'down' | 'flat';

export interface ChartPoint {
  /** ISO timestamp, used for the machine-readable table cell. */
  at: string;
  /** Short human label, e.g. "Nov 15". */
  label: string;
  value: number;
}

export interface ChartCardData {
  title: string;
  subtitle?: string;
  /** Pre-formatted current value. */
  currentValue: string;
  trend: { direction: TrendDirection; label: string };
  timeRange: string;
  /** Unit used in the tabular equivalent, e.g. "USD". */
  unit: string;
  points: ChartPoint[];
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'audit';
export type LogSource = 'suite' | 'game' | 'bridge';

/** C3: every automated action carries the rule and threshold that justified it. */
export interface LogRule {
  id: string;
  description: string;
  observed: string;
  threshold: string;
}

export interface LogLineData {
  id: string;
  /** ISO timestamp for <time dateTime>. */
  timestamp: string;
  /** Short local display time, e.g. "14:02:11". */
  timeLabel?: string;
  level: LogLevel;
  source: LogSource;
  message: string;
  rule?: LogRule;
}

export type AlertSeverity = 'critical' | 'warning' | 'info';

export interface AlertData {
  id: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  /** The trigger condition and the threshold it crossed. */
  threshold: string;
  triggeredAt: string;
  /** Short local display time for the trigger, e.g. "14:02:11". */
  triggeredAtLabel?: string;
  action?: { label: string };
}

export type ConfigValidationState = 'valid' | 'invalid' | 'pending';

export interface ConfigValidation {
  state: ConfigValidationState;
  message?: string;
}

export interface ConfigFieldData {
  id: string;
  label: string;
  description?: string;
  value: string;
  unit?: string;
  inputType?: 'text' | 'number';
  min?: number;
  max?: number;
  step?: number;
}

export type ConnectionStatus = 'degraded' | 'reconnecting' | 'disconnected';

export interface ConnectionDegradedData {
  status: ConnectionStatus;
  reason: string;
  lastUpdateAt: string;
  /** Short local display time for the last successful update, e.g. "14:02:11". */
  lastUpdateLabel?: string;
  /** What the suite has paused while the link is down. */
  paused: string[];
  reconnect: {
    attempt: number;
    maxAttempts: number;
    nextRetryInSeconds: number;
  };
}
