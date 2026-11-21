import type { KeyboardEvent } from 'react';
import type { ServerRowData } from '../types';
import { formatRam } from '../lib/format';
import { Icon } from './Icon';

export interface ServerListRowProps {
  server: ServerRowData;
  selected?: boolean;
  onSelect?: (hostname: string) => void;
}

/**
 * U2 — one server row. Render inside a <tbody> of a table whose header matches
 * the cells. The row itself becomes keyboard-selectable when onSelect is given.
 *
 * RAM, ports and running scripts are telemetry fields: getAllServers cannot
 * supply them (doctrine finding F7).
 */
export function ServerListRow({ server, selected = false, onSelect }: ServerListRowProps) {
  const freeRam = Math.max(0, server.maxRam - server.usedRam);

  function handleKeyDown(event: KeyboardEvent<HTMLTableRowElement>) {
    if (!onSelect) {
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onSelect(server.hostname);
    }
  }

  return (
    <tr
      className={selected ? 'data-row is-selected' : 'data-row'}
      data-hostname={server.hostname}
      data-selected={selected ? 'true' : undefined}
      aria-selected={onSelect ? selected : undefined}
      tabIndex={onSelect ? 0 : undefined}
      onClick={onSelect ? () => onSelect(server.hostname) : undefined}
      onKeyDown={handleKeyDown}
    >
      <th scope="row" className="data-row__host">
        <span className="mono">{server.hostname}</span>
        {server.purchasedByPlayer ? <span className="tag">purchased</span> : null}
      </th>
      <td data-label="Admin">
        <span className={server.hasAdminRights ? 'state state--ok' : 'state state--muted'}>
          <Icon name={server.hasAdminRights ? 'ok' : 'lock'} size={13} />
          {server.hasAdminRights ? 'Rooted' : 'No admin'}
        </span>
      </td>
      <td data-label="RAM">
        <span className="mono">{formatRam(freeRam)} free</span>
        <span className="muted"> / {formatRam(server.maxRam)}</span>
      </td>
      <td data-label="Ports">
        <span className="mono">
          {server.openPorts} / {server.requiredPorts}
        </span>
        <span className="muted"> open</span>
      </td>
      <td data-label="Scripts">
        <span className="mono">{server.runningScripts}</span>
        <span className="muted"> running</span>
      </td>
    </tr>
  );
}
