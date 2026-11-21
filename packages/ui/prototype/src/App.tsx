import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertBanner,
  ChartCard,
  ConfigField,
  ConnectionDegradedState,
  EmptyState,
  LogLine,
  PlayerStatBlock,
  ScriptRow,
  ServerListRow,
  SystemDashboardHeader,
} from './components';
import type { ConfigValidation } from './types';
import { formatMoneyCompact } from './lib/format';
import {
  bn1Alerts,
  bn1ConfigFields,
  bn1Connection,
  bn1DegradedSystemHeader,
  bn1Disconnected,
  bn1EmptyChart,
  bn1HacknetHeader,
  bn1Logs,
  bn1MoneyChart,
  bn1Player,
  bn1Scripts,
  bn1Servers,
} from './mocks/bn1';

type ThemeName = 'dark' | 'high-contrast';

const initialConfig = Object.fromEntries(
  bn1ConfigFields.map((field) => [field.id, field.value]),
);

function GallerySection({
  id,
  title,
  requirement,
  children,
}: {
  id: string;
  title: string;
  requirement: string;
  children: ReactNode;
}) {
  return (
    <section className="gallery-section" aria-labelledby={id}>
      <div className="gallery-section__head">
        <h2 id={id}>{title}</h2>
        <span className="tag">{requirement}</span>
      </div>
      {children}
    </section>
  );
}

export default function App() {
  const [theme, setTheme] = useState<ThemeName>('dark');
  const [selectedServer, setSelectedServer] = useState('home');
  const [scripts, setScripts] = useState(bn1Scripts);
  const [scriptNotice, setScriptNotice] = useState<string | null>(null);
  const [hacknetPaused, setHacknetPaused] = useState(false);
  const [selectedLog, setSelectedLog] = useState('log-1');
  const [alerts, setAlerts] = useState(bn1Alerts);
  const [alertNotice, setAlertNotice] = useState<string | null>(null);
  const [configValues, setConfigValues] = useState<Record<string, string>>(initialConfig);
  const [appliedAt, setAppliedAt] = useState<Record<string, string>>({
    'hacknet-spend-cap': '14:01:02',
  });
  const [retryRequested, setRetryRequested] = useState(false);

  const hacknetData = useMemo(
    () => ({ ...bn1HacknetHeader, paused: hacknetPaused }),
    [hacknetPaused],
  );

  function stopScript(pid: number) {
    const stopped = scripts.find((script) => script.pid === pid);
    setScripts((current) => current.filter((script) => script.pid !== pid));
    if (stopped) {
      setScriptNotice(`Stopped ${stopped.name} (pid ${stopped.pid}). It will not be restarted automatically.`);
    }
  }

  function updateConfig(id: string, value: string) {
    setConfigValues((current) => ({ ...current, [id]: value }));
    setAppliedAt((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
  }

  function applyConfig(id: string) {
    setAppliedAt((current) => ({ ...current, [id]: '14:06:12' }));
  }

  function dismissAlert(id: string) {
    setAlerts((current) => current.filter((alert) => alert.id !== id));
    setAlertNotice('Alert dismissed for this session.');
  }

  return (
    <div className="app" data-theme={theme}>
      <a className="skip-link" href="#gallery">
        Skip to component gallery
      </a>

      <header className="app-header">
        <div>
          <p className="eyebrow">Bitburner automation · BN1 fixtures · mock data only</p>
          <h1>Component gallery</h1>
          <p className="app-header__lede">
            The ten design components from <code>design.md</code>, rendered with realistic BitNode 1
            data. No bridge is connected and nothing on this page leaves the machine.
          </p>
        </div>

        <div className="app-header__aside">
          <p className="local-badge">
            <span aria-hidden="true">●</span> Local only · no account · no outbound requests
          </p>
          <button
            type="button"
            className="button"
            aria-pressed={theme === 'high-contrast'}
            onClick={() => setTheme(theme === 'dark' ? 'high-contrast' : 'dark')}
          >
            {theme === 'dark' ? 'Use high-contrast theme' : 'Use dark theme'}
          </button>
        </div>
      </header>

      <main id="gallery">
        <GallerySection id="player-stat-block" title="Player stat block" requirement="U1">
          <p className="variant-label">Normal — money, level, experience, multipliers</p>
          <PlayerStatBlock data={bn1Player} />
        </GallerySection>

        <GallerySection id="server-list-row" title="Server list row" requirement="U2">
          <p className="variant-label">
            Normal, selected, no-admin and player-purchased rows. The searchable parent list is out
            of scope; these are rows, keyboard-selectable with Enter or Space.
          </p>
          <div className="table-wrap">
            <table className="data-table server-table">
              <caption>
                BitNode 1 servers. RAM, ports and running scripts are suite telemetry, not Remote
                API fields.
              </caption>
              <thead>
                <tr>
                  <th scope="col">Hostname</th>
                  <th scope="col">Admin</th>
                  <th scope="col">RAM</th>
                  <th scope="col">Ports</th>
                  <th scope="col">Scripts</th>
                </tr>
              </thead>
              <tbody>
                {bn1Servers.map((server) => (
                  <ServerListRow
                    key={server.hostname}
                    server={server}
                    selected={server.hostname === selectedServer}
                    onSelect={setSelectedServer}
                  />
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted" role="status">
            Selected server: <span className="mono">{selectedServer}</span>
          </p>
        </GallerySection>

        <GallerySection id="script-row" title="Script row" requirement="U3">
          <p className="variant-label">
            Running, paused and error states. Stop is two-step and names its consequence.
          </p>
          {scripts.length > 0 ? (
            <ul className="script-list">
              {scripts.map((script) => (
                <ScriptRow key={script.pid} script={script} onStop={stopScript} />
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No scripts running"
              description="Every script has been stopped from this mock session. In the real UI, the suite supervisor would repopulate this list from telemetry once it resumes."
              hint="Restart the suite from the system dashboard to bring its scripts back."
            />
          )}
          {scriptNotice ? (
            <p className="notice" role="status">
              {scriptNotice}
            </p>
          ) : null}
        </GallerySection>

        <GallerySection id="system-dashboard-header" title="System dashboard header" requirement="U4">
          <p className="variant-label">Healthy and degraded — each metric names its threshold</p>
          <div className="two-up">
            <SystemDashboardHeader
              data={hacknetData}
              onTogglePause={() => setHacknetPaused((paused) => !paused)}
            />
            <SystemDashboardHeader data={bn1DegradedSystemHeader} />
          </div>
        </GallerySection>

        <GallerySection id="chart-card" title="Chart card" requirement="U5">
          <p className="variant-label">
            Normal with a textual data table, and empty when the bridge has no history.
          </p>
          <div className="two-up">
            <ChartCard data={bn1MoneyChart} formatValue={formatMoneyCompact} />
            <ChartCard data={bn1EmptyChart} formatValue={formatMoneyCompact} />
          </div>
        </GallerySection>

        <GallerySection id="log-line" title="Log line" requirement="U6">
          <p className="variant-label">
            Every line carries its rule and threshold (C3). Tab to a line, then press Enter or Space
            to select it.
          </p>
          <ul className="log-list" aria-label="Fixture log lines">
            {bn1Logs.map((line) => (
              <LogLine
                key={line.id}
                line={line}
                selected={line.id === selectedLog}
                onSelect={setSelectedLog}
              />
            ))}
          </ul>
          <p className="muted" role="status">
            Selected log: <span className="mono">{selectedLog}</span>
          </p>
        </GallerySection>

        <GallerySection id="alert-banner" title="Alert banner" requirement="U7">
          <p className="variant-label">
            Critical, warning and info; each is announced with role="alert" and shows its trigger.
          </p>
          <div className="stack">
            {alerts.map((alert) => (
              <AlertBanner
                key={alert.id}
                alert={alert}
                onDismiss={dismissAlert}
                onAction={(id) => setAlertNotice(`Mock action from ${id}: would open the script manager.`)}
              />
            ))}
            {alerts.length === 0 ? (
              <p className="notice" role="status">
                No alerts. The fixture set is dismissed for this session. Restart the gallery to
                reset it.
              </p>
            ) : null}
          </div>
          {alertNotice ? (
            <p className="notice" role="status">
              {alertNotice}
            </p>
          ) : null}
        </GallerySection>

        <GallerySection id="config-field" title="Config field" requirement="U8">
          <p className="variant-label">
            Valid and invalid states. Invalid values cannot be applied; valid ones apply hot.
          </p>
          <div className="config-grid">
            {bn1ConfigFields.map((field) => {
              const value = configValues[field.id] ?? field.value;
              const invalidHp = field.id === 'min-hp' && Number(value) < 25;
              const validation: ConfigValidation = invalidHp
                ? {
                    state: 'invalid',
                    message:
                      'Must be at least 25%. Lower values let hack batches run when a failed hack could end the run.',
                  }
                : { state: 'valid' };
              return (
                <ConfigField
                  key={field.id}
                  {...field}
                  value={value}
                  validation={validation}
                  onChange={(next) => updateConfig(field.id, next)}
                  onApply={() => applyConfig(field.id)}
                  appliedAt={appliedAt[field.id]}
                />
              );
            })}
          </div>
        </GallerySection>

        <GallerySection id="empty-state" title="Empty state" requirement="design.md">
          <p className="variant-label">
            Explains what would appear here and why it is empty, instead of rendering a blank panel.
          </p>
          <EmptyState
            title="No coding contracts on the network"
            description="Contracts appear here when a rooted server hosts one. The last sweep at 14:02 found none — BN1 has no contract-bearing servers rooted yet."
            hint="Run scan-analyze, or wait for the contract module's next sweep."
            action={{
              label: 'Open contract settings (mock)',
              onClick: () => setAlertNotice('Mock: would open the contract settings panel.'),
            }}
          />
        </GallerySection>

        <GallerySection id="connection-degraded-state" title="Connection degraded state" requirement="U7">
          <p className="variant-label">
            Reconnecting and disconnected. The component accepts no values at all, so stale numbers
            cannot be mistaken for current ones.
          </p>
          <div className="stack">
            <ConnectionDegradedState
              data={bn1Connection}
              onRetryNow={() => setRetryRequested(true)}
            />
            <ConnectionDegradedState data={bn1Disconnected} />
          </div>
          {retryRequested ? (
            <p className="notice" role="status">
              Retry requested — the mock bridge is not connected, so nothing changed.
            </p>
          ) : null}
        </GallerySection>
      </main>

      <footer className="app-footer">
        <p>
          Mock-data prototype. Components are presentational; no bridge client, WebSocket, fetch or
          persistence is present in this app.
        </p>
      </footer>
    </div>
  );
}
