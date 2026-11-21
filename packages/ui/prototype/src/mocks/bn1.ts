import type {
  AlertData,
  ChartCardData,
  ConfigFieldData,
  ConnectionDegradedData,
  LogLineData,
  PlayerStatBlockData,
  ScriptRowData,
  ServerRowData,
  SystemDashboardData,
} from '../types';

/**
 * Realistic BitNode 1 fixture data for the gallery. BN1 is the source-genesis
 * node: no gang, corporation, sleeves or Bladeburner yet, so the fixtures focus
 * on the hacking economy, Hacknet, contracts and the player panel.
 *
 * Every number here is a mock. Nothing in this folder talks to the bridge.
 */

export const bn1Player: PlayerStatBlockData = {
  playerName: 'munkien',
  bitnodeLabel: 'BitNode 1 — Source Genesis',
  hp: { current: 187, max: 210 },
  playtime: '2d 14h 12m',
  karma: -12.4,
  money: {
    label: 'Money',
    value: '$12.4m',
    delta: { value: '+$1.8m', direction: 'up', timeframe: 'last hour', sentiment: 'good' },
  },
  hackingLevel: {
    label: 'Hacking level',
    value: '312',
    delta: { value: '+4', direction: 'up', timeframe: 'last hour', sentiment: 'good' },
  },
  experience: { current: 2_184_530, nextLevelAt: 2_640_000 },
  multipliers: [
    { id: 'hacking', label: 'Hacking', value: 1.42 },
    { id: 'hacking_exp', label: 'Hacking exp', value: 1.18 },
    { id: 'hacknet_node_money', label: 'Hacknet node money', value: 1.3 },
    { id: 'crime_success', label: 'Crime success', value: 1.05 },
  ],
};

export const bn1Servers: ServerRowData[] = [
  {
    hostname: 'home',
    hasAdminRights: true,
    maxRam: 64,
    usedRam: 41.5,
    openPorts: 5,
    requiredPorts: 0,
    runningScripts: 4,
  },
  {
    hostname: 'n00dles',
    hasAdminRights: true,
    maxRam: 4,
    usedRam: 3.5,
    openPorts: 0,
    requiredPorts: 0,
    runningScripts: 1,
  },
  {
    hostname: 'foodnstuff',
    hasAdminRights: true,
    maxRam: 16,
    usedRam: 12.8,
    openPorts: 2,
    requiredPorts: 2,
    runningScripts: 2,
  },
  {
    hostname: 'sigma-cosmetics',
    hasAdminRights: true,
    maxRam: 16,
    usedRam: 0,
    openPorts: 2,
    requiredPorts: 2,
    runningScripts: 0,
  },
  {
    hostname: 'joesguns',
    hasAdminRights: true,
    maxRam: 16,
    usedRam: 15.2,
    openPorts: 3,
    requiredPorts: 2,
    runningScripts: 2,
  },
  {
    hostname: 'harakiri-sushi',
    hasAdminRights: true,
    maxRam: 16,
    usedRam: 8.4,
    openPorts: 3,
    requiredPorts: 2,
    runningScripts: 1,
  },
  {
    hostname: 'hong-fang-tea',
    hasAdminRights: true,
    maxRam: 16,
    usedRam: 0,
    openPorts: 2,
    requiredPorts: 2,
    runningScripts: 0,
  },
  {
    hostname: 'max-hardware',
    hasAdminRights: false,
    maxRam: 32,
    usedRam: 0,
    openPorts: 1,
    requiredPorts: 3,
    runningScripts: 0,
  },
  {
    hostname: 'pserv-01',
    hasAdminRights: true,
    purchasedByPlayer: true,
    maxRam: 32,
    usedRam: 24,
    openPorts: 5,
    requiredPorts: 0,
    runningScripts: 2,
  },
];

export const bn1Scripts: ScriptRowData[] = [
  {
    pid: 1042,
    name: 'auto-hack.js',
    threads: 2,
    ram: 3.5,
    ticks: 318,
    status: 'running',
    lastLog:
      'Hack n00dles: 2 threads, $1,240 per cycle — rule income-target, threshold ≥ $1,000/cycle.',
  },
  {
    pid: 1043,
    name: 'weaken.js',
    threads: 8,
    ram: 14,
    ticks: 240,
    status: 'running',
    lastLog: 'Weaken joesguns: security 12.4 → 11.6 — rule batch.window, threshold 2.0 s.',
  },
  {
    pid: 1044,
    name: 'grow.js',
    threads: 6,
    ram: 10.5,
    ticks: 288,
    status: 'paused',
    lastLog: 'Paused by player at 13:58:04 — no suite restart.',
  },
  {
    pid: 1051,
    name: 'contract-solver.js',
    threads: 1,
    ram: 5.25,
    ticks: 62,
    status: 'error',
    lastLog: 'Contract 7f2a: unsupported type "Compression III" — rule contract.types, threshold all known.',
  },
];

export const bn1HacknetHeader: SystemDashboardData = {
  systemName: 'Hacknet',
  description: 'Node purchases and upgrades, kept above the money reserve floor.',
  phase: 'Phase 2 — node expansion',
  status: 'healthy',
  statusLabel: 'Healthy — spend within cap',
  metric: { label: 'Nodes online', value: '7', unit: 'of 8 target' },
  threshold: { label: 'Spend cap', value: '$2.0m', relation: 'at most' },
  paused: false,
};

export const bn1DegradedSystemHeader: SystemDashboardData = {
  systemName: 'Hacknet',
  description: 'Node purchases and upgrades, kept above the money reserve floor.',
  phase: 'Phase 2 — node expansion',
  status: 'degraded',
  statusLabel: 'Degraded — reserve floor breached',
  metric: { label: 'Money reserve', value: '$1.8m' },
  threshold: { label: 'Reserve floor', value: '$2.0m', relation: 'at least' },
  paused: false,
};

export const bn1MoneyChart: ChartCardData = {
  title: 'Money',
  subtitle: 'Hacking income and Hacknet profit, net of purchases.',
  currentValue: '$12.4m',
  trend: { direction: 'up', label: 'up 113.1% over 7 days' },
  timeRange: 'Last 7 days — one point per day',
  unit: 'USD',
  points: [
    { at: '2026-11-15T00:00:00.000Z', label: 'Nov 15', value: 5_820_000 },
    { at: '2026-11-16T00:00:00.000Z', label: 'Nov 16', value: 6_450_000 },
    { at: '2026-11-17T00:00:00.000Z', label: 'Nov 17', value: 7_310_000 },
    { at: '2026-11-18T00:00:00.000Z', label: 'Nov 18', value: 8_040_000 },
    { at: '2026-11-19T00:00:00.000Z', label: 'Nov 19', value: 9_260_000 },
    { at: '2026-11-20T00:00:00.000Z', label: 'Nov 20', value: 10_880_000 },
    { at: '2026-11-21T00:00:00.000Z', label: 'Nov 21', value: 12_400_000 },
  ],
};

export const bn1EmptyChart: ChartCardData = {
  title: 'Hacknet income',
  subtitle: 'Hourly production for the selected node.',
  currentValue: '—',
  trend: { direction: 'flat', label: 'no change recorded' },
  timeRange: 'Last 24 hours',
  unit: 'USD',
  points: [],
};

export const bn1Logs: LogLineData[] = [
  {
    id: 'log-1',
    timestamp: '2026-11-21T14:02:11.000Z',
    timeLabel: '14:02:11',
    level: 'audit',
    source: 'suite',
    message: 'Bought Hacknet node 7 for $1.84m.',
    rule: {
      id: 'hacknet.spend',
      description: 'Purchase allowed only under the configured cap',
      observed: '$1.84m',
      threshold: 'cap $2.0m',
    },
  },
  {
    id: 'log-2',
    timestamp: '2026-11-21T14:01:37.000Z',
    timeLabel: '14:01:37',
    level: 'warn',
    source: 'suite',
    message: 'Skipped augmentation purchase: cost would breach the money reserve.',
    rule: {
      id: 'aug.reserve',
      description: 'Augmentation routing keeps the reserve floor intact',
      observed: '$9.4m cost vs $1.8m reserve',
      threshold: 'reserve ≥ $2.0m',
    },
  },
  {
    id: 'log-3',
    timestamp: '2026-11-21T14:00:52.000Z',
    timeLabel: '14:00:52',
    level: 'info',
    source: 'game',
    message: 'Rooted harakiri-sushi with 3 open ports.',
    rule: {
      id: 'root.ports',
      description: 'Root attempted when hacking level meets the server requirement',
      observed: 'level 312',
      threshold: 'required 280',
    },
  },
  {
    id: 'log-4',
    timestamp: '2026-11-21T13:59:18.000Z',
    timeLabel: '13:59:18',
    level: 'error',
    source: 'suite',
    message: 'Grow finished after the batch window on joesguns; the batch was re-queued.',
    rule: {
      id: 'batch.window',
      description: 'A batch must finish inside its scheduling window',
      observed: '2.7 s',
      threshold: '≤ 2.0 s',
    },
  },
  {
    id: 'log-5',
    timestamp: '2026-11-21T13:58:04.000Z',
    timeLabel: '13:58:04',
    level: 'debug',
    source: 'bridge',
    message: 'Bridge poll completed: getSaveFile and getAllServers in 41 ms.',
    rule: {
      id: 'bridge.poll',
      description: 'One poll per configured interval',
      observed: '41 ms',
      threshold: '250 ms budget',
    },
  },
];

export const bn1Alerts: AlertData[] = [
  {
    id: 'alert-hp',
    severity: 'critical',
    title: 'HP below the hack-batch floor',
    message:
      'HP fell to 14% while weakening joesguns. Hack batches are paused so a failed hack cannot end the run.',
    threshold: 'HP 14% — threshold: must stay at least 25%',
    triggeredAt: '2026-11-21T14:02:11.000Z',
    triggeredAtLabel: '14:02:11',
    action: { label: 'Open script manager' },
  },
  {
    id: 'alert-spend',
    severity: 'warning',
    title: 'Hacknet spend cap reached',
    message:
      'The next node costs $2.1m, which would exceed the configured cap. Upgrades continue.',
    threshold: 'Planned spend $2.1m — threshold: at most $2.0m',
    triggeredAt: '2026-11-21T13:56:45.000Z',
    triggeredAtLabel: '13:56:45',
  },
  {
    id: 'alert-reconnect',
    severity: 'info',
    title: 'Game link restored',
    message: 'The bridge reconnected after a 12-second outage. No actions were taken while paused.',
    threshold: 'Outage 12 s — threshold: reconnect within 30 s',
    triggeredAt: '2026-11-21T13:44:09.000Z',
    triggeredAtLabel: '13:44:09',
  },
];

export const bn1ConfigFields: ConfigFieldData[] = [
  {
    id: 'hacknet-spend-cap',
    label: 'Hacknet spend cap',
    description: 'The suite will not buy or upgrade a node past this amount in one cycle.',
    value: '2000000',
    unit: 'USD',
    inputType: 'number',
    min: 0,
    step: 100000,
  },
  {
    id: 'money-reserve-floor',
    label: 'Money reserve floor',
    description: 'Purchases pause when the balance would fall below this floor.',
    value: '1500000',
    unit: 'USD',
    inputType: 'number',
    min: 0,
    step: 100000,
  },
  {
    id: 'min-hp',
    label: 'Minimum HP for hack batches',
    description: 'Hack batches pause when HP drops below this percentage.',
    value: '15',
    unit: '%',
    inputType: 'number',
    min: 0,
    max: 100,
    step: 1,
  },
  {
    id: 'batch-window',
    label: 'Batch completion window',
    description: 'Maximum time for one weaken/grow/hack batch before it is re-queued.',
    value: '2000',
    unit: 'ms',
    inputType: 'number',
    min: 250,
    step: 50,
  },
];

export const bn1Connection: ConnectionDegradedData = {
  status: 'reconnecting',
  reason:
    'Lost the game connection at 14:02:11 (WebSocket closed, code 1006). The suite is paused and will not act until the link returns.',
  lastUpdateAt: '2026-11-21T14:02:11.000Z',
  lastUpdateLabel: '14:02:11',
  paused: [
    'Hack batches and weaken/grow scheduling',
    'Hacknet node purchases',
    'Augmentation routing',
    'Script manager commands',
  ],
  reconnect: { attempt: 3, maxAttempts: 5, nextRetryInSeconds: 8 },
};

export const bn1Disconnected: ConnectionDegradedData = {
  status: 'disconnected',
  reason:
    'The bridge could not reach the game after five attempts. Check that Bitburner is open and the Remote API is enabled.',
  lastUpdateAt: '2026-11-21T13:57:02.000Z',
  lastUpdateLabel: '13:57:02',
  paused: [
    'All automation modules',
    'Hacknet node purchases',
    'File mirror',
    'Script manager commands',
  ],
  reconnect: { attempt: 5, maxAttempts: 5, nextRetryInSeconds: 30 },
};
