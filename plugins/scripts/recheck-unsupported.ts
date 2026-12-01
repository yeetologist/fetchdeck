import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const CHALLENGE_MARKERS = [
  "cf-chl",
  "Just a moment",
  "ddos-guard",
  "DDoS-Guard",
  "challenge-platform",
] as const;

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CONCURRENCY = 24;
const TIMEOUT_MS = 8_000;

const IGNORED_API_HOSTS = [
  "google.com",
  "googleapis.com",
  "gstatic.com",
  "recaptcha.net",
  "cloudflare.com",
  "hcaptcha.com",
  "facebook.com",
  "twitter.com",
  "youtube.com",
  "w3.org",
  "schema.org",
  "example.com",
  "jdownloader.org",
  "appwork.org",
  "github.com",
  "wikipedia.org",
] as const;

interface TableRow {
  readonly javaPlugin: string;
  readonly kind: string;
  readonly domains: string;
  readonly tranco: string;
  readonly note: string;
}

interface Section {
  readonly title: string;
  readonly proseLines: string[];
  readonly hasTable: boolean;
  readonly rows: TableRow[];
}

interface HomeProbeResult {
  readonly kind: "ok" | "challenge" | "http" | "error";
  readonly status?: number;
  readonly label: string;
}

interface ApiProbeResult {
  readonly url: string;
  readonly reachable: boolean;
  readonly label: string;
}

interface SvnScanResult {
  readonly apiUrls: string[];
  readonly customUa?: string;
}

function isChallengeResponse(status: number, body: string): boolean {
  if (status !== 403 && status !== 503) {
    return false;
  }
  return CHALLENGE_MARKERS.some((marker) => body.includes(marker));
}

function stripJavaComments(src: string): string {
  return src.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match) =>
    match.startsWith('"') ? match : "",
  );
}

function primaryDomainOf(domainsCell: string): string {
  const first = domainsCell.split(",")[0]?.trim() ?? "";
  return first
    .replace(/\s*\(\+\d+\)$/, "")
    .trim()
    .toLowerCase();
}

function allDomainLabels(domainsCell: string): string[] {
  const out: string[] = [];
  for (const part of domainsCell.split(",")) {
    const clean = part
      .replace(/\s*\(\+\d+\)$/, "")
      .trim()
      .toLowerCase();
    if (!clean) {
      continue;
    }
    out.push(clean);
    const label = clean.split(".")[0];
    if (label && label.length >= 3) {
      out.push(label);
    }
  }
  return out;
}

function registrableDomain(host: string): string {
  const parts = host
    .toLowerCase()
    .replace(/^www\./, "")
    .split(".");
  if (parts.length <= 2) {
    return parts.join(".");
  }
  return parts.slice(-2).join(".");
}

function isIgnoredHost(host: string): boolean {
  const lower = host.toLowerCase();
  return IGNORED_API_HOSTS.some((ignored) => lower === ignored || lower.endsWith(`.${ignored}`));
}

function normalizeCandidateUrl(raw: string): string | null {
  const cleaned = raw.replace(/[",;)'\\]+$/, "").trim();
  try {
    const parsed = new URL(cleaned);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname?.includes(".") || isIgnoredHost(parsed.hostname)) {
      return null;
    }
    // Trim path to at most 3 segments so template placeholders don't break base probes
    const segs = parsed.pathname.split("/").filter((s) => s.length > 0 && !s.includes("%"));
    const basePath = segs.length > 0 ? `/${segs.slice(0, 3).join("/")}` : "";
    return `${parsed.origin}${basePath}`;
  } catch {
    return null;
  }
}

function scanSvnPlugin(
  svnPluginsDir: string,
  kind: string,
  javaPlugin: string,
  primaryDomain: string,
): SvnScanResult {
  if (javaPlugin === "Offline.java") {
    return { apiUrls: [] };
  }
  const subDir = kind === "decrypter" ? "decrypter" : "hoster";
  const filePath = join(svnPluginsDir, subDir, javaPlugin);
  if (!existsSync(filePath)) {
    return { apiUrls: [] };
  }

  const clean = stripJavaComments(readFileSync(filePath, "utf8"));
  const found = new Set<string>();

  // 1. Static API URLs: https://api.<host>/... or https://<host>/(api|ajax|graphql|v1|v2)/...
  const apiSubdomainRe = /https?:\/\/api\.[a-z0-9.-]+(?:\/[a-z0-9._/-]*)?/gi;
  for (const m of clean.matchAll(apiSubdomainRe)) {
    const norm = normalizeCandidateUrl(m[0]);
    if (norm) {
      found.add(norm);
    }
  }

  const apiPathRe = /https?:\/\/[a-z0-9.-]+\/(?:api|ajax|graphql|v[12])(?:\/[a-z0-9._/-]*)?/gi;
  for (const m of clean.matchAll(apiPathRe)) {
    const norm = normalizeCandidateUrl(m[0]);
    if (norm) {
      found.add(norm);
    }
  }

  // 2. Dynamic host concatenation: "https://api." + getHost() or "https://www." + getHost() + "/ajax/..."
  if (primaryDomain) {
    if (/"https?:\/\/api\."\s*\+\s*(?:this\.)?getHost\(\)/i.test(clean)) {
      const norm = normalizeCandidateUrl(`https://api.${primaryDomain}`);
      if (norm) {
        found.add(norm);
      }
    }
    const dynPathRe =
      /"https?:\/\/(?:www\.)?"\s*\+\s*(?:this\.)?getHost\(\)\s*\+\s*"(\/(?:api|ajax|graphql|v[12])[^"]*)"/gi;
    for (const m of clean.matchAll(dynPathRe)) {
      const pathPart = m[1] ?? "";
      const norm = normalizeCandidateUrl(`https://${primaryDomain}${pathPart}`);
      if (norm) {
        found.add(norm);
      }
    }
  }

  // Extract custom User-Agent if explicitly set
  let customUa: string | undefined;
  const uaMatch =
    /(?:getHeaders\(\)\.put|setCustomHeader)\s*\(\s*"User-Agent"\s*,\s*"([^"]{2,120})"\s*\)/i.exec(
      clean,
    );
  if (uaMatch?.[1]) {
    customUa = uaMatch[1];
  }

  // Rank: prefer URLs matching the plugin's registrable domain, then api.*
  const targetReg = primaryDomain ? registrableDomain(primaryDomain) : "";
  const sorted = Array.from(found).sort((a, b) => {
    const aHost = new URL(a).hostname.toLowerCase();
    const bHost = new URL(b).hostname.toLowerCase();
    const aMatch = targetReg && registrableDomain(aHost) === targetReg ? 1 : 0;
    const bMatch = targetReg && registrableDomain(bHost) === targetReg ? 1 : 0;
    if (aMatch !== bMatch) {
      return bMatch - aMatch;
    }
    const aApi = aHost.startsWith("api.") ? 1 : 0;
    const bApi = bHost.startsWith("api.") ? 1 : 0;
    if (aApi !== bApi) {
      return bApi - aApi;
    }
    return a.length - b.length;
  });

  // Only keep URLs that match the plugin's registrable domain (avoids unrelated third-party URLs in comments/code)
  const domainMatched = targetReg
    ? sorted.filter((u) => registrableDomain(new URL(u).hostname) === targetReg)
    : sorted;

  return {
    apiUrls: domainMatched.slice(0, 2),
    ...(customUa ? { customUa } : {}),
  };
}

async function probeHomepage(domain: string): Promise<HomeProbeResult> {
  try {
    const resp = await fetch(`https://${domain}/`, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await resp.text();
    if (isChallengeResponse(resp.status, body)) {
      return { kind: "challenge", status: resp.status, label: "challenge" };
    }
    if (resp.status < 400) {
      return { kind: "ok", status: resp.status, label: `http-${resp.status}` };
    }
    return { kind: "http", status: resp.status, label: `http-${resp.status}` };
  } catch {
    return { kind: "error", label: "error" };
  }
}

async function probeApiUrl(url: string, customUa?: string): Promise<ApiProbeResult> {
  try {
    const resp = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": customUa ?? USER_AGENT,
        Accept: "application/json, */*;q=0.8",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await resp.text();
    if (isChallengeResponse(resp.status, body)) {
      return { url, reachable: false, label: `challenge(${resp.status})` };
    }
    const contentType = (resp.headers.get("content-type") ?? "").toLowerCase();
    const isJson = contentType.includes("json");
    const reachable =
      resp.status < 400 ||
      (isJson && resp.status < 500) ||
      resp.status === 401 ||
      resp.status === 405 ||
      resp.status === 422;
    const uaTag = customUa ? `, ua: ${customUa}` : "";
    return {
      url,
      reachable,
      label: `http-${resp.status}${uaTag}`,
    };
  } catch {
    return { url, reachable: false, label: "error" };
  }
}

async function runPool<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const idx = nextIndex;
      nextIndex += 1;
      const item = items[idx];
      if (item !== undefined) {
        results[idx] = await worker(item);
      }
    }
  }

  const workers = Array.from({ length: Math.min(limit, items.length) }, () => runWorker());
  await Promise.all(workers);
  return results;
}

function parseUnsupportedMd(content: string): { preamble: string[]; sections: Section[] } {
  const lines = content.split(/\r?\n/);
  const preamble: string[] = [];
  const sections: Section[] = [];
  let current: Section | null = null;

  for (const line of lines) {
    const headingMatch = /^## (.+?) \(\d+\)\s*$/.exec(line);
    if (headingMatch?.[1]) {
      current = {
        title: headingMatch[1],
        proseLines: [],
        hasTable: false,
        rows: [],
      };
      sections.push(current);
      continue;
    }

    if (!current) {
      preamble.push(line);
      continue;
    }

    if (line.startsWith("| Java plugin |") || line.startsWith("|---|")) {
      current = { ...current, hasTable: true };
      sections[sections.length - 1] = current;
      continue;
    }

    if (line.startsWith("| `")) {
      const parts = line.split("|").map((p) => p.trim());
      if (parts.length >= 6) {
        const javaPlugin = (parts[1] ?? "").replace(/^`|`$/g, "");
        current.rows.push({
          javaPlugin,
          kind: parts[2] ?? "",
          domains: parts[3] ?? "",
          tranco: parts[4] ?? "",
          note: parts[5] ?? "",
        });
        continue;
      }
    }

    if (!current.hasTable) {
      current.proseLines.push(line);
    }
  }

  return { preamble, sections };
}

function formatRow(row: TableRow): string {
  return `| \`${row.javaPlugin}\` | ${row.kind} | ${row.domains} | ${row.tranco} | ${row.note} |`;
}

function buildMapBotWallIndex(rustDir: string): Map<string, string> {
  const byUnit = new Map<string, string>();
  for (const rel of ["MAP.md", "docs/archive/MAP-history.md"]) {
    const full = join(rustDir, rel);
    if (!existsSync(full)) {
      continue;
    }
    for (const line of readFileSync(full, "utf8").split(/\r?\n/)) {
      const unitMatch = /^\|\s*`([^`]+)`\s*\|/.exec(line);
      if (unitMatch?.[1]) {
        byUnit.set(unitMatch[1], line.toLowerCase());
      }
    }
  }
  return byUnit;
}

function wasSkippedForBotWall(row: TableRow, mapByUnit: Map<string, string>): boolean {
  const unitMatch = /`([^`]+)`/.exec(row.note);
  if (!unitMatch?.[1]) {
    return false;
  }
  const mapLine = mapByUnit.get(unitMatch[1]);
  if (!mapLine) {
    return false;
  }
  if (!/(bot wall|cloudflare|challenge|403)/i.test(mapLine)) {
    return false;
  }
  const labels = allDomainLabels(row.domains);
  for (const label of labels) {
    const idx = mapLine.indexOf(label);
    if (idx === -1) {
      continue;
    }
    const closeParen = mapLine.indexOf(")", idx);
    const semi = mapLine.indexOf(";", idx);
    const end =
      closeParen !== -1 && (semi === -1 || closeParen < semi)
        ? closeParen + 1
        : Math.min(mapLine.length, idx + 60);
    const window = mapLine.slice(idx, end);
    if (/(bot wall|cloudflare|challenge|403)/i.test(window)) {
      return true;
    }
  }
  return false;
}

function trancoNumber(tranco: string): number {
  const n = Number.parseInt(tranco, 10);
  return Number.isFinite(n) ? n : Number.POSITIVE_INFINITY;
}

function compareRowsByTranco(a: TableRow, b: TableRow): number {
  const aRank = trancoNumber(a.tranco);
  const bRank = trancoNumber(b.tranco);
  if (aRank !== bRank) {
    return aRank - bRank;
  }
  const byPlugin = a.javaPlugin.localeCompare(b.javaPlugin);
  if (byPlugin !== 0) {
    return byPlugin;
  }
  return a.domains.localeCompare(b.domains);
}

async function main(): Promise<void> {
  const rustDir = resolve(import.meta.dir, "../..");
  const unsupportedPath = join(rustDir, "UNSUPPORTED.md");
  const svnPluginsDir = resolve(rustDir, "../svn_trunk/src/jd/plugins");

  const originalContent = readFileSync(unsupportedPath, "utf8");
  const { preamble, sections } = parseUnsupportedMd(originalContent);
  const totalRowsBefore = sections.reduce((sum, s) => sum + s.rows.length, 0);

  const skippedSection = sections.find((s) => s.title === "Skipped, with a reason");
  const deadSection = sections.find((s) => s.title === "Dead in the census, still dead on recheck");
  if (!skippedSection || !deadSection) {
    throw new Error("Expected sections not found in UNSUPPORTED.md");
  }

  const challengeRows = deadSection.rows.filter((r) => r.note.includes("census: challenge"));
  const targetRows = [...skippedSection.rows, ...challengeRows];
  const mapByUnit = buildMapBotWallIndex(rustDir);

  // 1. Static svn_trunk scan
  const scanByKey = new Map<string, SvnScanResult>();
  const uniqueDomains = new Set<string>();
  const uniqueApiProbes = new Map<string, { url: string; customUa?: string }>();

  for (const row of targetRows) {
    if (row.javaPlugin === "Offline.java") {
      continue;
    }
    const domain = primaryDomainOf(row.domains);
    if (domain) {
      uniqueDomains.add(domain);
    }
    const key = `${row.kind}:${row.javaPlugin}:${domain}`;
    if (!scanByKey.has(key)) {
      const scan = scanSvnPlugin(svnPluginsDir, row.kind, row.javaPlugin, domain);
      scanByKey.set(key, scan);
      for (const apiUrl of scan.apiUrls) {
        const probeKey = `${apiUrl}|${scan.customUa ?? ""}`;
        if (!uniqueApiProbes.has(probeKey)) {
          uniqueApiProbes.set(probeKey, {
            url: apiUrl,
            ...(scan.customUa ? { customUa: scan.customUa } : {}),
          });
        }
      }
    }
  }

  console.log(
    `Probing ${uniqueDomains.size} unique homepages and ${uniqueApiProbes.size} extracted svn_trunk API endpoints...`,
  );

  // 2. Live homepage probes
  const domainList = Array.from(uniqueDomains);
  const homeResultsList = await runPool(domainList, CONCURRENCY, probeHomepage);
  const homeByDomain = new Map<string, HomeProbeResult>();
  for (let i = 0; i < domainList.length; i += 1) {
    const d = domainList[i];
    const r = homeResultsList[i];
    if (d && r) {
      homeByDomain.set(d, r);
    }
  }

  // 3. Live API probes
  const apiEntries = Array.from(uniqueApiProbes.entries());
  const apiResultsList = await runPool(apiEntries, CONCURRENCY, ([, req]) =>
    probeApiUrl(req.url, req.customUa),
  );
  const apiByKey = new Map<string, ApiProbeResult>();
  for (let i = 0; i < apiEntries.length; i += 1) {
    const entry = apiEntries[i];
    const r = apiResultsList[i];
    if (entry && r) {
      apiByKey.set(entry[0], r);
    }
  }

  // 4. Evaluate promotions
  const promoted: TableRow[] = [];
  let promotedFromChallengeHome = 0;
  let promotedFromChallengeApiOnly = 0;
  let promotedFromSkippedApi = 0;
  let promotedFromSkippedBotWall = 0;

  const remainingDead: TableRow[] = [];
  for (const row of deadSection.rows) {
    if (!row.note.includes("census: challenge") || row.javaPlugin === "Offline.java") {
      remainingDead.push(row);
      continue;
    }
    const domain = primaryDomainOf(row.domains);
    const home = homeByDomain.get(domain);
    const scan = scanByKey.get(`${row.kind}:${row.javaPlugin}:${domain}`);
    const reachableApi = scan?.apiUrls
      .map((u) => apiByKey.get(`${u}|${scan.customUa ?? ""}`))
      .find((res) => res?.reachable);

    if (home?.kind === "ok" || reachableApi) {
      const parts = ["from challenge", `home: ${home?.label ?? "n/a"}`];
      if (reachableApi) {
        parts.push(`api: ${reachableApi.url} (${reachableApi.label})`);
      }
      if (home?.kind === "ok") {
        promotedFromChallengeHome += 1;
      } else {
        promotedFromChallengeApiOnly += 1;
      }
      promoted.push({ ...row, note: parts.join("; ") });
    } else {
      remainingDead.push(row);
    }
  }

  const remainingSkipped: TableRow[] = [];
  for (const row of skippedSection.rows) {
    if (row.javaPlugin === "Offline.java") {
      remainingSkipped.push(row);
      continue;
    }
    const domain = primaryDomainOf(row.domains);
    const home = homeByDomain.get(domain);
    const scan = scanByKey.get(`${row.kind}:${row.javaPlugin}:${domain}`);
    const reachableApi = scan?.apiUrls
      .map((u) => apiByKey.get(`${u}|${scan.customUa ?? ""}`))
      .find((res) => res?.reachable);
    const botWallSkip = wasSkippedForBotWall(row, mapByUnit);

    if (reachableApi || (botWallSkip && home?.kind === "ok")) {
      const unitMatch = /`([^`]+)`/.exec(row.note);
      const origin = unitMatch?.[1] ? `from skipped (${unitMatch[1]})` : "from skipped";
      const parts = [origin, `home: ${home?.label ?? "n/a"}`];
      if (reachableApi) {
        parts.push(`api: ${reachableApi.url} (${reachableApi.label})`);
        promotedFromSkippedApi += 1;
      } else {
        parts.push("was bot-wall skip");
        promotedFromSkippedBotWall += 1;
      }
      promoted.push({ ...row, note: parts.join("; ") });
    } else {
      remainingSkipped.push(row);
    }
  }

  promoted.sort(compareRowsByTranco);

  // 5. Rebuild UNSUPPORTED.md
  const newSections: Section[] = [];
  for (const sec of sections) {
    if (sec.title === "Wave 13 candidates (recovered)") {
      continue;
    }
    if (sec.title === "Skipped, with a reason") {
      newSections.push({ ...sec, rows: remainingSkipped });
    } else if (sec.title === "Dead in the census, still dead on recheck") {
      newSections.push({ ...sec, rows: remainingDead });
    } else {
      newSections.push(sec);
    }
    if (sec.title === "Never triaged") {
      newSections.push({
        title: "Wave 13 candidates (recovered)",
        proseLines: [
          "",
          "Recovered from `census: challenge` false positives (HTTP 200 pages carrying Cloudflare's passive `challenge-platform` beacon), `svn_trunk` API-backed plugins, and prior bot-wall skips that now answer cleanly. Sorted by Tranco rank.",
          "",
        ],
        hasTable: true,
        rows: promoted,
      });
    }
  }

  const totalRowsAfter = newSections.reduce((sum, s) => sum + s.rows.length, 0);
  if (totalRowsBefore !== totalRowsAfter) {
    throw new Error(`Row count mismatch: before=${totalRowsBefore}, after=${totalRowsAfter}`);
  }

  const outLines: string[] = [...preamble];
  for (const sec of newSections) {
    outLines.push(`## ${sec.title} (${sec.rows.length})`);
    for (const p of sec.proseLines) {
      outLines.push(p);
    }
    if (sec.hasTable) {
      outLines.push("| Java plugin | Kind | Domains | Tranco | Note |");
      outLines.push("|---|---|---|---|---|");
      for (const r of sec.rows) {
        outLines.push(formatRow(r));
      }
      outLines.push("");
    }
  }

  writeFileSync(
    unsupportedPath,
    `${outLines
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trimEnd()}\n`,
  );

  console.log("\n=== Recheck Summary ===");
  console.log(`Total rows preserved: ${totalRowsAfter}`);
  console.log(`Promoted to Wave 13 candidates: ${promoted.length}`);
  console.log(`  - from census: challenge (homepage ok): ${promotedFromChallengeHome}`);
  console.log(`  - from census: challenge (API only):    ${promotedFromChallengeApiOnly}`);
  console.log(`  - from Skipped (svn_trunk API):         ${promotedFromSkippedApi}`);
  console.log(`  - from Skipped (bot-wall now ok):       ${promotedFromSkippedBotWall}`);
  console.log(`Remaining Skipped: ${remainingSkipped.length}`);
  console.log(`Remaining Dead:    ${remainingDead.length}`);
  console.log("\nTop 20 Wave 13 candidates:");
  for (const r of promoted.slice(0, 20)) {
    console.log(`  [${r.tranco || "-"}] ${r.javaPlugin} (${r.kind}) ${r.domains} — ${r.note}`);
  }
}

await main();
