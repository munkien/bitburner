#!/usr/bin/env node
/**
 * G3/K6 API coverage matrix for Bitburner v3.0.1.
 *
 * The committed `docs/api-manifest.json` is the complete documented surface:
 * - every leaf NS API entry parsed from v3.0.1 NetscriptDefinitions.d.ts
 *   (top-level functions/properties and namespace members, including
 *   `ns.heart.break`), pinned by source SHA-256;
 * - every Remote API method from the v3.0.1 protocol table.
 *
 * The check scans production suite/bridge sources (never tests, testing
 * fakes or simulation-only code), marks each entry used or not-applicable with
 * a reason, and compares the generated README feature-matrix summary and
 * `docs/API_COVERAGE.md` byte-for-byte. Any new usage, protocol method or
 * manifest entry without regenerated docs fails until covered.
 *
 * Usage:
 *   node tools/api-coverage.mjs --check
 *   node tools/api-coverage.mjs --write
 *   node tools/api-coverage.mjs --write-manifest --definitions <NetscriptDefinitions.d.ts>
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as espree from "espree";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MANIFEST_PATH = "docs/api-manifest.json";
const COVERAGE_DOC_PATH = "docs/API_COVERAGE.md";
const README_PATH = "README.md";
const PROTOCOL_PATH = "packages/bridge/src/protocol.ts";
const RESEARCH_PATH = "docs/research/remote-api-protocol.md";
const README_START = "<!-- api-coverage:start -->";
const README_END = "<!-- api-coverage:end -->";

const NS_NAMESPACES = new Set([
  "hacknet",
  "bladeburner",
  "codingcontract",
  "cloud",
  "dnet",
  "format",
  "gang",
  "go",
  "sleeve",
  "stock",
  "formulas",
  "stanek",
  "infiltration",
  "corporation",
  "ui",
  "singularity",
  "grafting",
]);

const PORT_TYPES = {
  HacknetPort: "hacknet",
  AccessStockPort: "stock",
  StockPort: "stock",
  ContractPort: "codingcontract",
  CorporationPort: "corporation",
  SleevePort: "sleeve",
  SleeveBladeburnerPort: "bladeburner",
  SleeveGangPort: "gang",
  GangPort: "gang",
  BladeburnerPort: "bladeburner",
  CloudPort: "cloud",
  SingularityPort: "singularity",
};

const REMOTE_REASONS = {
  getFile:
    "Not issued: the bridge compares trees with getAllFiles; single-file reads are reserved for a future UI pull.",
  getFileMetadata:
    "Not issued: the mirror reads all file metadata with getAllFileMetadata instead.",
  deleteFile: "Never issued: C2 forbids deleting game files.",
  getFileNames:
    "Not issued: the mirror lists files and contents together with getAllFiles.",
  calculateRam:
    "Not issued: static RAM is derived locally by tools/push.mjs and the RAM boundary tests.",
  getDefinitionFile:
    "Not issued at runtime: this matrix is generated offline from the pinned v3.0.1 definitions.",
  getSaveFile:
    "Not issued yet: bridge polling and rotating save snapshots are not implemented (issue #12); the save decoder is ready.",
  getAllServers:
    "Not issued yet: bridge polling is not implemented (issue #12); the mirror does not require server topology.",
};

const FULL_NAMESPACE_REASONS = {
  dnet: "Darknet is not implemented by any suite module.",
  format: "Suite logs plain strings from config thresholds and does not use the formatting namespace.",
  go: "IPvGO is outside the suite's automation scope.",
  formulas: "Suite uses local v3.0.1 rule tables instead of paying the 5 GB formulas namespace RAM cost in game.",
  stanek: "Stanek's Gift grid is not implemented by the suite.",
  infiltration: "Infiltration is not implemented by the suite.",
  grafting: "Grafting is not implemented by the suite.",
  ui: "The UI namespace is not used by headless in-game workers.",
};

const NAMESPACE_REASONS = {
  hacknet:
    "Not needed by the Hacknet strategy; it uses the marked node/hash/upgrade methods plus configured hashSpend names.",
  bladeburner:
    "Not needed by the current Bladeburner strategy; actions come from observations and config-driven skill, city, chaos and HP rules.",
  codingcontract:
    "Not needed by the contracts worker; it solves contracts from type/data and submits answers with attempt.",
  cloud:
    "Not needed by the cloud-purchase path, which lists purchased servers, prices a new server and purchases it.",
  gang: "Not needed by the gang module; it joins an existing gang and manages members, tasks, equipment, ascension and territory warfare.",
  sleeve:
    "Not needed by the sleeves strategy; it uses the marked task setters, purchasable augmentation, cost and purchase APIs.",
  stock:
    "Not needed by the stock strategy; it reads quotes, positions and orders through the marked API set and gates trades by config caps/reserves.",
  corporation:
    "Not needed by the core corporation strategy; products, research, exports, upgrades and IPO are tracked separately in issue #7.",
  singularity:
    "Not needed by the progression/completion paths; the marked subset covers faction work, augmentation purchases/installs, home RAM, TOR/programs and world-daemon completion.",
};

const TOP_LEVEL_REASONS = {
  "ns.pid":
    "Top-level script PID property is not read; workers track processes through ps and exec/kill results.",
  "ns.enums":
    "Suite transcribes the v3.0.1 rule tables in module types instead of reading ns.enums at runtime.",
  "ns.heart.break":
    "Hidden kill API is not used by automation.",
  "ns.rm": "Never issued: C2 forbids deleting game files.",
  "ns.getHacknetMultipliers":
    "Hacknet multipliers come from configured/pinned rule tables and getBitNodeMultipliers; this helper is not used.",
  "ns.getServerMoneyAvailable":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerMaxMoney":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerGrowth":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerSecurityLevel":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerMinSecurityLevel":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerBaseSecurityLevel":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerUsedRam":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerRequiredHackingLevel":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.getServerNumPortsRequired":
    "Not needed: suite reads one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.hasRootAccess":
    "Not needed: suite reads hasAdminRights through one getServer() snapshot per observation, refresh, or explicit whitelist checks.",
  "ns.hasTorRouter":
    "Not needed: the rooting path purchases TOR through singularity.purchaseTor and treats its own refusal as the gate.",
  "ns.serverExists":
    "Not needed: suite iterates ps/ls and observed server lists rather than probing names with serverExists.",
  "ns.getHostname":
    "Not needed: suite targets home explicitly and reads hostnames from ps/getServer observations.",
  "ns.getIP":
    "Not needed: suite addresses servers by hostname rather than IP.",
  "ns.dnsLookup":
    "Not needed: suite addresses servers by hostname rather than IP.",
  "ns.getFunctionRamCost":
    "Not issued in game: static RAM is derived offline from pinned RamCostGenerator data and tools/push.mjs.",
  "ns.dynamicImport":
    "Not needed: game entrypoints are bundled by tools/push.mjs; runtime dynamic imports are not used.",
  "ns.ramOverride":
    "Not needed: bundle RAM budgets are fixed by tools/push.mjs and the RAM boundary tests.",
  "ns.write":
    "Used only through file writes; suite writes /data JSON files with explicit overwrite mode.",
};

const TOP_LEVEL_PATTERN_REASONS = [
  {
    pattern:
      /^ns\.(printRaw|printf|sprintf|vsprintf|tprintRaw|tprintf|disableLog|enableLog|isLogEnabled|getScriptLogs|getRecentScripts|alert|toast|prompt)$/,
    reason:
      "Suite logging uses plain print/tprint lines; rich formatting, log toggles, dialogs and past-log readers are not needed.",
  },
  {
    pattern:
      /^ns\.(tryWritePort|nextPortWrite|peek|clear|clearPort|writePort|readPort|getPortHandle)$/,
    reason: "Inter-process state is file-based under /data; Netscript ports are not used.",
  },
  {
    pattern:
      /^ns\.(run|spawn|killall|exit|scriptRunning|scriptKill|getRunningScript|getScriptName)$/,
    reason:
      "Workers launch and restart through spawn in main.ts, exec/ps/kill in bootstrap/supervisor.ts and getScriptRam for the RAM router; other script-control helpers are not used.",
  },
  {
    pattern: /^ns\.(getHackingMultipliers|getTotalScriptIncome|getScriptIncome|getTotalScriptExpGain|getScriptExpGain|getMoneySources)$/,
    reason:
      "Suite derives multipliers from getBitNodeMultipliers/config tables and reports status from its own observation and ledger.",
  },
  {
    pattern: /^ns\.(wget|mv|getFileMetadata)$/,
    reason:
      "Code and files are deployed through the bridge mirror; in-game transfer/rename/file-metadata helpers are not used.",
  },
  {
    pattern: /^ns\.(flags|atExit|share|getSharePower|hackAnalyzeThreads|hackAnalyzeChance|asleep)$/,
    reason:
      "Workers receive explicit argument arrays, persist state each cycle and do not use CLI flags, exit hooks, share power or extra analyzers.",
  },
];

const SPECIFIC_NS_REASONS = {
  "ns.codingcontract.getDescription":
    "Not needed: the contracts worker reads type/data and submits answers without fetching descriptions.",
  "ns.codingcontract.getContract":
    "Not needed: the contracts worker reads contract type/data through the marked calls.",
  "ns.codingcontract.createDummyContract":
    "Not used: the suite never creates dummy coding contracts.",
  "ns.cloud.deleteServer": "Never issued: C2 forbids deleting game servers/files.",
  "ns.cloud.upgradeServer":
    "Not needed: the cloud purchase plan buys new servers rather than upgrading existing ones.",
  "ns.cloud.getServerUpgradeCost":
    "Not needed: the cloud purchase plan does not upgrade existing servers.",
  "ns.cloud.getServerLimit":
    "Not needed: the purchase plan calls cloud.getServerNames and compares against the configured cap without querying the cloud server limit.",
  "ns.cloud.getRamLimit":
    "Not needed: RAM budgets are handled by the purchase logic without querying the cloud RAM limit.",
  "ns.cloud.renameServer": "Not needed: cloud servers retain their generated names.",
  "ns.stock.purchase4SMarketData":
    "Never purchased: UI-only 4S data panel; the access ladder buys purchase4SMarketDataTixApi when needed.",
  "ns.stock.has4SData":
    "Not used: suite checks has4SDataTixApi instead; the UI-only 4S data panel is ignored.",
  "ns.stock.getSaleGain":
    "Not used: the executor prices exits with getBidPrice/getAskPrice and live sale calls.",
  "ns.stock.purchase4SMarketDataTixApi":
    "Used by the 4S access ladder once the spend gates allow it.",
  "ns.bladeburner.stopBladeburnerAction":
    "Not used: the strategy switches actions by starting the replacement directly.",
  "ns.bladeburner.setActionLevel":
    "Not used: autolevel and skill upgrades drive action levels; manual level overrides are not changed.",
  "ns.bladeburner.joinBladeburnerFaction":
    "Not used: the suite auto-joins the Bladeburner division; faction joining is left to the player.",
  "ns.bladeburner.nextUpdate":
    "Not used: the worker polls on its own configured evaluation interval rather than the game's UI update helper.",
  "ns.singularity.softReset":
    "Not used: suite prestige proceeds through installAugmentations or world-daemon completion, not a manual soft reset.",
  "ns.singularity.exportGame":
    "Not used: save export/reset is outside automated progression.",
  "ns.singularity.exportGameBonus":
    "Not used: save export/reset is outside automated progression.",
  "ns.singularity.hospitalize":
    "Not used: HP/hospitalization is observed rather than requested from the game.",
  "ns.singularity.createProgram":
    "Not used: programs are purchased on the darkweb via purchaseProgram rather than created.",
  "ns.singularity.commitCrime":
    "Used by the player Homicide objective: commits Homicide until crime.targetKills is reached.",
  "ns.singularity.stopAction":
    "Used to stop an active Homicide once crime.targetKills is reached or the objective is disabled.",
  "ns.singularity.getCrimeChance":
    "Not used: Homicide is the fixed objective; success chance is not needed for the kill-count target.",
  "ns.singularity.getCrimeStats":
    "Not used: Homicide is the fixed objective; crime stats are not needed for the kill-count target.",
  "ns.singularity.universityCourse":
    "Not used: player schooling is not automated by the suite.",
  "ns.singularity.gymWorkout":
    "Not used: player gym training is not automated by the suite.",
  "ns.singularity.travelToCity":
    "Not used: player travel is not automated by the suite.",
  "ns.singularity.upgradeHomeCores":
    "Not used: home CPU cores are not purchased automatically (RAM upgrades are).",
  "ns.singularity.getUpgradeHomeCoresCost":
    "Not used: home CPU cores are not purchased automatically.",
  "ns.singularity.workForCompany":
    "Not used: progression works for factions, not companies.",
  "ns.singularity.quitJob":
    "Not used: progression does not manage company jobs.",
  "ns.singularity.applyToCompany":
    "Not used: progression does not manage company jobs.",
  "ns.singularity.getCompanyPositionInfo":
    "Not used: progression does not manage company jobs.",
  "ns.singularity.getCompanyPositions":
    "Not used: progression does not manage company jobs.",
  "ns.singularity.getCompanyRep":
    "Not used: progression does not manage company jobs.",
  "ns.singularity.getCompanyFavor":
    "Not used: progression does not manage company jobs.",
  "ns.singularity.getCompanyFavorGain":
    "Not used: progression does not manage company jobs.",
  "ns.hacknet.getHashUpgrades":
    "Not used: configured hashSpend entries name the hash upgrades; the runtime catalogue is not queried.",
  "ns.gang.createGang":
    "Not used: the gang module manages an existing gang and its members.",
  "ns.gang.renameMember": "Not used: gang member names are left unchanged.",
  "ns.gang.getChanceToWinClash":
    "Not used: territory warfare is toggled with setTerritoryWarfare; clash simulation is not queried.",
  "ns.gang.getAllGangInformation":
    "Not used: the worker reads getGangInformation for the fields it needs.",
  "ns.sleeve.setToIdle": "Not used: managed sleeves are assigned configured tasks or recovery.",
  "ns.sleeve.setToCompanyWork": "Not used: sleeve strategy assigns factions, crime, gym or Bladeburner actions.",
  "ns.sleeve.setToUniversityCourse": "Not used: sleeve strategy does not assign university courses.",
  "ns.sleeve.getSleeveAugmentations":
    "Not used: sleeve augmentation purchasing uses the purchasable-augmentation list and purchase API.",
  "ns.sleeve.getSleeveAugmentationPrice":
    "Not used: prices come from the purchasable-augmentation list.",
  "ns.sleeve.getSleeveAugmentationRepReq":
    "Not used: prices come from the purchasable-augmentation list.",
  "ns.corporation.canCreateCorporation":
    "Not used: the corporation strategy checks hasCorporation and creates through the configured plan.",
  "ns.corporation.getUpgradeLevel":
    "Not used by the core corporation scope; upgrades are tracked in issue #7.",
  "ns.corporation.getUpgradeLevelCost":
    "Not used by the core corporation scope; upgrades are tracked in issue #7.",
  "ns.corporation.getConstants":
    "Not used by the core corporation strategy; constants are encoded in the pinned corporation rules.",
  "ns.corporation.getIndustryData":
    "Not used by the core corporation strategy; industry selection is config-driven.",
  "ns.corporation.getMaterialData":
    "Not used by the core corporation strategy; material rules are pinned in the fake/rules tables.",
};

function compareNames(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function stripCommentsForTypes(source) {
  let out = "";
  let i = 0;
  let state = "code";
  while (i < source.length) {
    const c = source[i];
    const n = source[i + 1];
    if (state === "code") {
      if (c === "/" && n === "/") {
        state = "line";
        i += 2;
        continue;
      }
      if (c === "/" && n === "*") {
        state = "block";
        i += 2;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        state = c;
        out += " ";
        i += 1;
        continue;
      }
      out += c;
      i += 1;
      continue;
    }
    if (state === "line") {
      if (c === "\n") {
        state = "code";
        out += "\n";
      }
      i += 1;
      continue;
    }
    if (state === "block") {
      if (c === "*" && n === "/") {
        state = "code";
        i += 2;
      } else {
        i += 1;
      }
      continue;
    }
    // string or template literal
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === state) {
      state = "code";
      i += 1;
      continue;
    }
    i += 1;
  }
  return out;
}

function findInterfaces(source) {
  const withoutComments = source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\/\/[^\n]*/g, "");
  const out = new Map();
  const re =
    /(?:^|\n)\s*(?:export\s+)?interface\s+([A-Za-z0-9_]+)(?:\s+extends\s+([^\{]+))?\s*\{/g;
  let match;
  while ((match = re.exec(withoutComments))) {
    const name = match[1];
    const extendsNames = (match[2] ?? "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean);
    let index = re.lastIndex;
    let depth = 1;
    const start = index;
    while (index < withoutComments.length && depth > 0) {
      const char = withoutComments[index++];
      if (char === "{") depth += 1;
      else if (char === "}") depth -= 1;
    }
    if (depth !== 0) throw new Error(`Unbalanced interface ${name} in definitions`);
    out.set(name, { extends: extendsNames, body: withoutComments.slice(start, index - 1) });
  }
  return out;
}

function parseInterfaceMembers(body) {
  const out = [];
  let i = 0;
  const isIdStart = (c) => /[A-Za-z_$]/.test(c ?? "");
  const isId = (c) => /[A-Za-z0-9_$]/.test(c ?? "");
  const skipDeclaration = () => {
    let depth = 0;
    while (i < body.length) {
      const c = body[i++];
      if ("{([".includes(c)) depth += 1;
      else if ("})]".includes(c)) depth -= 1;
      else if (c === ";" && depth <= 0) break;
    }
  };
  while (i < body.length) {
    while (i < body.length && /[\s;]/.test(body[i])) i += 1;
    if (i >= body.length) break;
    const start = i;
    const modifier = /^(?:readonly|static)\s+/.exec(body.slice(i));
    if (modifier) i += modifier[0].length;
    if (body[i] === "[" || body[i] === "<" || body[i] === "(") {
      skipDeclaration();
      continue;
    }
    if (!isIdStart(body[i])) {
      skipDeclaration();
      continue;
    }
    const nameStart = i;
    while (i < body.length && isId(body[i])) i += 1;
    const name = body.slice(nameStart, i);
    while (/\s/.test(body[i] ?? "")) i += 1;
    if (body[i] === "?") {
      i += 1;
      while (/\s/.test(body[i] ?? "")) i += 1;
    }
    let kind = null;
    if (body[i] === "(") kind = "method";
    else if (body[i] === ":") kind = "property";
    else {
      skipDeclaration();
      continue;
    }
    let depth = 0;
    while (i < body.length) {
      const c = body[i++];
      if ("{([".includes(c)) depth += 1;
      else if ("})]".includes(c)) depth -= 1;
      else if (c === ";" && depth <= 0) break;
    }
    const declaration = body.slice(start, i - 1).trim();
    let type = "";
    if (kind === "property") {
      const colon = declaration.indexOf(":");
      type = declaration
        .slice(colon + 1)
        .trim()
        .replace(/;$/, "")
        .trim();
    }
    out.push({ kind, name, type, declaration });
  }
  return out;
}

export function parseNsDefinitions(source) {
  const interfaces = findInterfaces(source);
  const nsInterface = interfaces.get("NS");
  if (!nsInterface) throw new Error("NS interface not found in definitions");
  const collected = new Map();
  const add = (name, kind) => {
    const existing = collected.get(name);
    if (existing !== undefined && existing !== kind) {
      throw new Error(`Conflicting kinds for ${name}: ${existing}/${kind}`);
    }
    collected.set(name, kind);
  };
  const collectInterface = (interfaceName, prefix, seen = new Set()) => {
    const definition = interfaces.get(interfaceName);
    if (!definition || seen.has(interfaceName)) return;
    seen.add(interfaceName);
    for (const parent of definition.extends) collectInterface(parent, prefix, seen);
    for (const member of parseInterfaceMembers(definition.body)) {
      if (member.kind === "property") {
        if (interfaces.has(member.type)) {
          collectInterface(member.type, `${prefix}${member.name}.`, seen);
        } else if (member.type.startsWith("{") && member.type.endsWith("}")) {
          for (const sub of parseInterfaceMembers(member.type.slice(1, -1))) {
            add(`${prefix}${member.name}.${sub.name}`, sub.kind);
          }
        } else {
          add(`${prefix}${member.name}`, "property");
        }
      } else {
        add(`${prefix}${member.name}`, "method");
      }
    }
  };
  for (const member of parseInterfaceMembers(nsInterface.body)) {
    if (member.kind === "method") {
      add(`ns.${member.name}`, "method");
    } else if (interfaces.has(member.type)) {
      collectInterface(member.type, `ns.${member.name}.`);
    } else if (member.type.startsWith("{") && member.type.endsWith("}")) {
      for (const sub of parseInterfaceMembers(member.type.slice(1, -1))) {
        add(`ns.${member.name}.${sub.name}`, sub.kind);
      }
    } else {
      add(`ns.${member.name}`, "property");
    }
  }
  return [...collected.entries()]
    .map(([name, kind]) => ({ name, kind }))
    .sort((a, b) => compareNames(a.name, b.name));
}

export function parseProtocolMethods(source) {
  const match = /export\s+const\s+METHODS\s*=\s*\[([\s\S]*?)\]\s*as\s+const\s*;/.exec(source);
  if (!match) throw new Error("METHODS array not found in protocol.ts");
  const methods = [...match[1].matchAll(/["']([A-Za-z0-9_]+)["']/g)].map((m) => m[1]);
  if (methods.length === 0) throw new Error("METHODS array is empty in protocol.ts");
  return methods;
}

export function parseResearchRemoteMethods(markdown) {
  const section = markdown.split(/^### 3\. Command set/m)[1]?.split(/^### /m)[0] ?? "";
  const methods = [];
  for (const line of section.split("\n")) {
    const match = /^\|\s*`([A-Za-z0-9_]+)`\s*\|/.exec(line.trim());
    if (match) methods.push(match[1]);
  }
  return methods;
}

function walkFiles(dir, filter) {
  const out = [];
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out;
}

function parseStripped(source, filename) {
  const javascript = stripTypeScriptTypes(source, { mode: "strip" });
  return espree.parse(javascript, {
    ecmaVersion: "latest",
    sourceType: "module",
    loc: true,
    range: true,
  });
}

function walkAst(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) walkAst(child, visit);
    } else if (value && typeof value === "object" && typeof value.type === "string") {
      walkAst(value, visit);
    }
  }
}

function memberChain(node) {
  if (!node) return null;
  if (node.type === "ChainExpression") return memberChain(node.expression);
  if (node.type === "Identifier") return [node.name];
  if (node.type === "MemberExpression") {
    const base = memberChain(node.object);
    if (!base) return null;
    if (!node.computed && node.property?.type === "Identifier") {
      return [...base, node.property.name];
    }
    if (node.computed && node.property?.type === "Literal" && typeof node.property.value === "string") {
      return [...base, node.property.value];
    }
    return null;
  }
  return null;
}

function manifestNsSet(manifest) {
  const names = new Set(manifest.ns.map((entry) => entry.name));
  const namespaces = new Set();
  for (const name of names) {
    const parts = name.split(".");
    if (parts.length >= 3) namespaces.add(parts[1]);
  }
  return { names, namespaces };
}

function collectPortAliases(source) {
  const aliases = new Map();
  const typedSource = stripCommentsForTypes(source);
  for (const [portType, namespace] of Object.entries(PORT_TYPES)) {
    const re = new RegExp(`\\b([A-Za-z_$][\\w$]*)\\s*:\\s*${portType}\\b`, "g");
    for (const match of typedSource.matchAll(re)) {
      aliases.set(match[1], ["ns", namespace]);
    }
  }
  return aliases;
}

function collectKnownPrefixes(names) {
  const prefixes = new Set(["ns"]);
  for (const name of names) {
    const parts = name.split(".");
    for (let index = 1; index < parts.length; index += 1) {
      prefixes.add(parts.slice(0, index).join("."));
    }
  }
  return prefixes;
}

function propertyKeyName(property) {
  if (property.computed) {
    return property.key?.type === "Literal" && typeof property.key.value === "string"
      ? property.key.value
      : null;
  }
  return property.key?.type === "Identifier" ? property.key.name : null;
}

export function scanNsUsageFromSource(source, filename = "source.ts", manifestNames = null) {
  const ast = parseStripped(source, filename);
  const aliases = collectPortAliases(source);
  const known = manifestNames;
  const knownPrefixes = known === null ? null : collectKnownPrefixes(known);
  const used = new Set();
  const unknown = new Set();
  const record = (candidate) => {
    if (known !== null) {
      if (known.has(candidate)) {
        used.add(candidate);
        return;
      }
      if (knownPrefixes?.has(candidate)) {
        // A namespace/container path such as `ns.stock` or `ns.formulas.hacking`
        // is not a leaf matrix entry; its members are recorded individually.
        return;
      }
      // Longest documented leaf prefix covers values such as `ns.args.length`
      // or `ns.enums.CityName` without creating phantom entries.
      let prefix = candidate;
      while (prefix.includes(".")) {
        prefix = prefix.slice(0, prefix.lastIndexOf("."));
        if (known.has(prefix)) {
          used.add(prefix);
          return;
        }
        if (prefix === "ns") break;
      }
    }
    unknown.add(candidate);
  };
  const resolveChain = (node) => {
    const raw = memberChain(node);
    if (!raw || raw.length === 0) return null;
    const prefix = aliases.get(raw[0]);
    const expanded = prefix ? [...prefix, ...raw.slice(1)] : raw;
    const nsIndex = expanded.indexOf("ns");
    return nsIndex >= 0 ? expanded.slice(nsIndex) : null;
  };
  walkAst(ast, (node) => {
    if (node.type === "VariableDeclarator") {
      if (!node.init) return;
      const initChain = resolveChain(node.init);
      if (!initChain) return;
      if (node.id?.type === "Identifier") {
        aliases.set(node.id.name, initChain);
        return;
      }
      if (node.id?.type === "ObjectPattern") {
        for (const property of node.id.properties) {
          if (property.type !== "Property") continue;
          const key = propertyKeyName(property);
          if (key === null) continue;
          const localName =
            property.value?.type === "Identifier"
              ? property.value.name
              : property.value?.type === "AssignmentPattern" &&
                  property.value.left?.type === "Identifier"
                ? property.value.left.name
                : null;
          const memberPrefix = [...initChain, key];
          record(memberPrefix.join("."));
          if (localName !== null) aliases.set(localName, memberPrefix);
        }
      }
      return;
    }
    if (node.type !== "MemberExpression") return;
    const chain = resolveChain(node);
    if (!chain || chain.length < 2) return;
    if (chain.length === 2 && NS_NAMESPACES.has(chain[1])) return;
    record(chain.join("."));
  });
  return { used: [...used].sort(compareNames), unknown: [...unknown].sort(compareNames) };
}

export function scanNsUsage(root = ROOT) {
  const manifest = JSON.parse(readFileSync(path.join(root, MANIFEST_PATH), "utf8"));
  const { names } = manifestNsSet(manifest);
  const sourceDir = path.join(root, "packages", "suite", "src");
  const files = walkFiles(sourceDir, (file) => {
    if (!file.endsWith(".ts")) return false;
    const relative = path.relative(sourceDir, file).replaceAll("\\", "/");
    return !relative.startsWith("testing/") && !relative.startsWith("simulation/");
  });
  const used = new Set();
  const unknown = new Set();
  for (const file of files) {
    const result = scanNsUsageFromSource(readFileSync(file, "utf8"), file, names);
    for (const name of result.used) used.add(name);
    for (const name of result.unknown) unknown.add(name);
  }
  return {
    used: [...used].sort(compareNames),
    unknown: [...unknown].sort(compareNames),
    files: files.length,
  };
}

export function scanRemoteUsage(root = ROOT) {
  const sourceDir = path.join(root, "packages", "bridge", "src");
  const files = walkFiles(sourceDir, (file) => file.endsWith(".ts"));
  const used = new Set();
  const unknown = new Set();
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const ast = parseStripped(source, file);
    walkAst(ast, (node) => {
      if (node.type !== "CallExpression") return;
      const callee = node.callee;
      if (
        callee?.type !== "MemberExpression" ||
        callee.computed ||
        callee.property?.type !== "Identifier" ||
        callee.property.name !== "request"
      ) {
        return;
      }
      const first = node.arguments?.[0];
      if (first?.type !== "Literal" || typeof first.value !== "string") return;
      used.add(first.value);
    });
  }
  return {
    used: [...used].sort(compareNames),
    unknown: [...unknown].sort(compareNames),
    files: files.length,
  };
}

function nsGroup(name) {
  const parts = name.split(".");
  return parts.length >= 3 ? `ns.${parts[1]}` : "ns (top-level)";
}

function nsReason(name) {
  if (SPECIFIC_NS_REASONS[name]) return SPECIFIC_NS_REASONS[name];
  if (TOP_LEVEL_REASONS[name]) return TOP_LEVEL_REASONS[name];
  const parts = name.split(".");
  if (parts.length >= 3) {
    const namespace = parts[1];
    if (FULL_NAMESPACE_REASONS[namespace]) return FULL_NAMESPACE_REASONS[namespace];
    if (NAMESPACE_REASONS[namespace]) return NAMESPACE_REASONS[namespace];
  }
  for (const entry of TOP_LEVEL_PATTERN_REASONS) {
    if (entry.pattern.test(name)) return entry.reason;
  }
  return "Not needed by the current headless suite modules; no production path calls this v3.0.1 API.";
}

function remoteReason(name) {
  return (
    REMOTE_REASONS[name] ??
    "Not needed by the current bridge implementation; no production path issues this Remote API method."
  );
}

function markdownTable(headers, align, rows) {
  const header = `| ${headers.join(" | ")} |`;
  const separator = `| ${align.join(" | ")} |`;
  const body = rows.map((row) => `| ${row.join(" | ")} |`);
  return [header, separator, ...body].join("\n");
}

function formatEscape(text) {
  return String(text).replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function generateCoverage({ manifest, usedNs, usedRemote }) {
  const nsUsed = new Set(usedNs);
  const remoteUsed = new Set(usedRemote);
  const nsRows = manifest.ns.map((entry) => {
    const used = nsUsed.has(entry.name);
    return {
      name: entry.name,
      kind: entry.kind,
      status: used ? "used" : "not-applicable",
      reason: used ? "—" : nsReason(entry.name),
      group: nsGroup(entry.name),
    };
  });
  const remoteRows = manifest.remote.map((entry) => {
    const used = remoteUsed.has(entry.name);
    return {
      name: entry.name,
      kind: entry.kind,
      status: used ? "used" : "not-applicable",
      reason: used ? "—" : remoteReason(entry.name),
    };
  });

  const groupOrder = [
    "ns (top-level)",
    ...[...new Set(manifest.ns.map((entry) => nsGroup(entry.name)))]
      .filter((group) => group !== "ns (top-level)")
      .sort(compareNames),
  ];
  const groupCounts = groupOrder.map((group) => {
    const rows = nsRows.filter((row) => row.group === group);
    const used = rows.filter((row) => row.status === "used").length;
    return { group, used, notApplicable: rows.length - used, total: rows.length };
  });
  const nsCounts = {
    used: nsRows.filter((row) => row.status === "used").length,
    notApplicable: nsRows.filter((row) => row.status !== "used").length,
    total: nsRows.length,
  };
  const remoteCounts = {
    used: remoteRows.filter((row) => row.status === "used").length,
    notApplicable: remoteRows.filter((row) => row.status !== "used").length,
    total: remoteRows.length,
  };
  const counts = {
    ns: nsCounts,
    remote: remoteCounts,
    total: {
      used: nsCounts.used + remoteCounts.used,
      notApplicable: nsCounts.notApplicable + remoteCounts.notApplicable,
      total: nsCounts.total + remoteCounts.total,
    },
    groups: groupCounts,
  };

  const summaryRows = [
    ...groupCounts.map((row) => [
      row.group === "ns (top-level)" ? "NS top-level" : row.group,
      String(row.used),
      String(row.notApplicable),
      String(row.total),
    ]),
    ["**NS API total**", `**${nsCounts.used}**`, `**${nsCounts.notApplicable}**`, `**${nsCounts.total}**`],
    ["Remote API", String(remoteCounts.used), String(remoteCounts.notApplicable), String(remoteCounts.total)],
    ["**All entries**", `**${counts.total.used}**`, `**${counts.total.notApplicable}**`, `**${counts.total.total}**`],
  ];
  const summaryTable = markdownTable(
    ["Surface / namespace", "Used", "Not applicable", "Total"],
    ["---", "---:", "---:", "---:"],
    summaryRows,
  );
  const readmeSummary = [
    README_START,
    "The feature matrix below is generated from `docs/api-manifest.json` and production-code usage.",
    "The full per-entry table is in [`docs/API_COVERAGE.md`](docs/API_COVERAGE.md).",
    "",
    summaryTable,
    README_END,
  ].join("\n");

  const lines = [];
  lines.push("# Bitburner v3.0.1 API coverage matrix");
  lines.push("");
  lines.push(
    "Generated by `npm run coverage:write` from `docs/api-manifest.json` and a scan of production suite and bridge sources. Checked by `npm run coverage` and the unit test; do not edit by hand.",
  );
  lines.push("");
  lines.push(`- Manifest source: Bitburner v3.0.1 \`src/ScriptEditor/NetscriptDefinitions.d.ts\` (SHA-256 \`${manifest.source.definitionsSha256}\`).`);
  lines.push(
    `- Remote API method list: \`${PROTOCOL_PATH}\` and \`${RESEARCH_PATH}\` (11 methods in v3.0.1).`,
  );
  lines.push(
    "- `used` means production suite/bridge code calls or issues the entry. `not-applicable` entries carry the reason they are not used.",
  );
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push(summaryTable);
  lines.push("");
  lines.push("## NS API entries");
  lines.push("");
  for (const group of groupOrder) {
    const rows = nsRows.filter((row) => row.group === group);
    lines.push(`### ${group === "ns (top-level)" ? "NS top-level" : group}`);
    lines.push("");
    lines.push(
      markdownTable(
        ["Entry", "Kind", "Status", "Reason"],
        ["---", "---", "---", "---"],
        rows.map((row) => [
          `\`${row.name}\``,
          row.kind,
          row.status,
          formatEscape(row.reason),
        ]),
      ),
    );
    lines.push("");
  }
  lines.push("## Remote API entries");
  lines.push("");
  lines.push(
    markdownTable(
      ["Method", "Kind", "Status", "Reason"],
      ["---", "---", "---", "---"],
      remoteRows.map((row) => [
        `\`${row.name}\``,
        row.kind,
        row.status,
        formatEscape(row.reason),
      ]),
    ),
  );
  lines.push("");
  return {
    tableMarkdown: lines.join("\n"),
    readmeSummary,
    counts,
  };
}

function validateManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== "object") return ["manifest is not an object"];
  if (!manifest.source || typeof manifest.source.definitionsSha256 !== "string") {
    errors.push("manifest.source.definitionsSha256 is missing");
  }
  if (!Array.isArray(manifest.ns)) errors.push("manifest.ns is not an array");
  if (!Array.isArray(manifest.remote)) errors.push("manifest.remote is not an array");
  if (errors.length > 0) return errors;
  const checkUnique = (entries, label) => {
    const seen = new Set();
    for (const entry of entries) {
      if (
        !entry ||
        typeof entry.name !== "string" ||
        !["method", "property"].includes(entry.kind)
      ) {
        errors.push(`${label} has malformed entry ${JSON.stringify(entry)}`);
        continue;
      }
      if (seen.has(entry.name)) errors.push(`${label} duplicates ${entry.name}`);
      seen.add(entry.name);
    }
  };
  checkUnique(manifest.ns, "manifest.ns");
  checkUnique(manifest.remote, "manifest.remote");
  return errors;
}

export function validateCoverage({ manifest, usedNs, usedRemote, tableText, readmeText, protocolMethods, researchMethods }) {
  const errors = validateManifest(manifest);
  if (errors.length > 0) return { ok: false, errors };

  const nsNames = new Set(manifest.ns.map((entry) => entry.name));
  const remoteNames = new Set(manifest.remote.map((entry) => entry.name));

  if (protocolMethods) {
    const protocolSet = new Set(protocolMethods);
    for (const method of protocolSet) {
      if (!remoteNames.has(method)) {
        errors.push(`protocol.ts method ${method} is missing from docs/api-manifest.json`);
      }
    }
    for (const method of remoteNames) {
      if (!protocolSet.has(method)) {
        errors.push(`manifest Remote API method ${method} is not in protocol.ts METHODS`);
      }
    }
  }
  if (researchMethods) {
    const researchSet = new Set(researchMethods);
    for (const method of researchSet) {
      if (!remoteNames.has(method)) {
        errors.push(`research Remote API doc entry ${method} is missing from docs/api-manifest.json`);
      }
    }
    for (const method of remoteNames) {
      if (!researchSet.has(method)) {
        errors.push(`manifest Remote API method ${method} is missing from docs/research/remote-api-protocol.md`);
      }
    }
  }
  for (const name of usedNs) {
    if (!nsNames.has(name)) errors.push(`production NS usage ${name} is not represented in the matrix manifest`);
  }
  for (const name of usedRemote) {
    if (!remoteNames.has(name)) errors.push(`production Remote API usage ${name} is not represented in the matrix manifest`);
  }
  if (errors.length > 0) return { ok: false, errors };

  const generated = generateCoverage({ manifest, usedNs, usedRemote });
  if (tableText !== null && generated.tableMarkdown !== tableText) {
    errors.push(`${COVERAGE_DOC_PATH} is stale; run npm run coverage:write`);
  }
  if (readmeText !== null) {
    const start = readmeText.indexOf(README_START);
    const end = readmeText.indexOf(README_END);
    if (start < 0 || end < 0 || end < start) {
      errors.push(`${README_PATH} is missing the ${README_START} / ${README_END} feature-matrix block`);
    } else {
      const existing = readmeText.slice(start, end + README_END.length);
      if (existing !== generated.readmeSummary) {
        errors.push(`${README_PATH} feature-matrix block is stale; run npm run coverage:write`);
      }
    }
  }
  return {
    ok: errors.length === 0,
    errors,
    counts: generated.counts,
    tableMarkdown: generated.tableMarkdown,
    readmeSummary: generated.readmeSummary,
  };
}

export function runCheck(root = ROOT) {
  const manifest = JSON.parse(readFileSync(path.join(root, MANIFEST_PATH), "utf8"));
  const protocolMethods = parseProtocolMethods(readFileSync(path.join(root, PROTOCOL_PATH), "utf8"));
  const researchMethods = parseResearchRemoteMethods(readFileSync(path.join(root, RESEARCH_PATH), "utf8"));
  const nsScan = scanNsUsage(root);
  const remoteScan = scanRemoteUsage(root);
  const tablePath = path.join(root, COVERAGE_DOC_PATH);
  const tableText = existsSync(tablePath) ? readFileSync(tablePath, "utf8") : "";
  const readmePath = path.join(root, README_PATH);
  const readmeText = existsSync(readmePath) ? readFileSync(readmePath, "utf8") : "";
  const errors = [];
  for (const name of nsScan.unknown) {
    errors.push(`production NS usage ${name} is not represented in docs/api-manifest.json`);
  }
  for (const name of remoteScan.unknown) {
    errors.push(`production Remote API usage ${name} is not represented in docs/api-manifest.json`);
  }
  const validated = validateCoverage({
    manifest,
    usedNs: nsScan.used,
    usedRemote: remoteScan.used,
    tableText,
    readmeText,
    protocolMethods,
    researchMethods,
  });
  errors.push(...validated.errors);
  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    counts: validated.counts,
    usedNs: nsScan.used,
    usedRemote: remoteScan.used,
    tableMarkdown: validated.tableMarkdown,
    readmeSummary: validated.readmeSummary,
  };
}

function writeCoverage(root = ROOT) {
  const manifest = JSON.parse(readFileSync(path.join(root, MANIFEST_PATH), "utf8"));
  const protocolMethods = parseProtocolMethods(readFileSync(path.join(root, PROTOCOL_PATH), "utf8"));
  const researchMethods = parseResearchRemoteMethods(readFileSync(path.join(root, RESEARCH_PATH), "utf8"));
  const nsScan = scanNsUsage(root);
  const remoteScan = scanRemoteUsage(root);
  const scanErrors = [
    ...nsScan.unknown.map((name) => `production NS usage ${name} is not represented in docs/api-manifest.json`),
    ...remoteScan.unknown.map((name) => `production Remote API usage ${name} is not represented in docs/api-manifest.json`),
  ];
  if (scanErrors.length > 0) {
    throw new Error(scanErrors.join("\n"));
  }
  const check = validateCoverage({
    manifest,
    usedNs: nsScan.used,
    usedRemote: remoteScan.used,
    tableText: null,
    readmeText: null,
    protocolMethods,
    researchMethods,
  });
  if (!check.ok) {
    throw new Error(check.errors.join("\n"));
  }
  writeFileSync(path.join(root, COVERAGE_DOC_PATH), check.tableMarkdown, "utf8");
  const readmePath = path.join(root, README_PATH);
  const readme = readFileSync(readmePath, "utf8");
  const start = readme.indexOf(README_START);
  const end = readme.indexOf(README_END);
  if (start < 0 || end < 0 || end < start) {
    throw new Error(`${README_PATH} must contain ${README_START} ... ${README_END}`);
  }
  const updated =
    readme.slice(0, start) + check.readmeSummary + readme.slice(end + README_END.length);
  writeFileSync(readmePath, updated, "utf8");
  return check;
}

function writeManifest(definitionsPath) {
  const source = readFileSync(definitionsPath, "utf8");
  const ns = parseNsDefinitions(source);
  const remote = parseProtocolMethods(readFileSync(path.join(ROOT, PROTOCOL_PATH), "utf8"))
    .map((name) => ({ name, kind: "method" }))
    .sort((a, b) => compareNames(a.name, b.name));
  const definitionsSha256 = createHash("sha256").update(source).digest("hex");
  const manifest = {
    source: {
      project: "bitburner-official/bitburner-src",
      tag: "v3.0.1",
      definitionsPath: "src/ScriptEditor/NetscriptDefinitions.d.ts",
      definitionsSha256,
      remoteMethodsPath: PROTOCOL_PATH,
    },
    ns,
    remote,
  };
  writeFileSync(path.join(ROOT, MANIFEST_PATH), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  return manifest;
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes("--write-manifest")) {
    const index = args.indexOf("--definitions");
    const definitionsPath = index >= 0 ? args[index + 1] : undefined;
    if (!definitionsPath) {
      console.error("usage: node tools/api-coverage.mjs --write-manifest --definitions <NetscriptDefinitions.d.ts>");
      process.exit(2);
    }
    const manifest = writeManifest(path.resolve(definitionsPath));
    console.log(`api-coverage: wrote ${MANIFEST_PATH} (${manifest.ns.length} NS, ${manifest.remote.length} Remote)`);
    return;
  }
  if (args.includes("--write")) {
    const result = writeCoverage();
    console.log(
      `api-coverage: wrote ${COVERAGE_DOC_PATH} and README feature matrix (${result.counts.total.used} used, ${result.counts.total.notApplicable} not-applicable, ${result.counts.total.total} total)`,
    );
    return;
  }
  const result = runCheck();
  if (!result.ok) {
    for (const error of result.errors) console.error(`api-coverage: ${error}`);
    process.exit(1);
  }
  console.log(
    `api-coverage: ok (${result.counts.ns.used} NS used, ${result.counts.remote.used} Remote used, ${result.counts.total.total} entries)`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`api-coverage: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
