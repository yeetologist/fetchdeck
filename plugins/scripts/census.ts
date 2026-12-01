import { lookup } from "node:dns/promises";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

type Family = "yetishare" | "xfilesharing" | "kvs" | "adlinkfly";

interface FamilyConfig {
  readonly baseClass: string;
  readonly fingerprint: RegExp;
}

const FAMILIES: Readonly<Record<Family, FamilyConfig>> = {
  yetishare: {
    baseClass: "YetiShareCore",
    fingerprint: /yetishare|ajax\/file_details|showFileInformation|\/account\/login/i,
  },
  xfilesharing: {
    baseClass: "XFileSharingProBasic",
    fingerprint: /name="op"|op=registration|XFileSharing|xfilesharing/i,
  },
  kvs: {
    baseClass: "KernelVideoSharingComV2",
    fingerprint: /kt_player|kernel-video-sharing|flashvars/i,
  },
  adlinkfly: {
    baseClass: "MightyScriptAdLinkFly",
    fingerprint: /adlinkfly|go-link|\/links\/go/i,
  },
};

const CHALLENGE_MARKERS = [
  "cf-chl",
  "Just a moment",
  "ddos-guard",
  "DDoS-Guard",
  "challenge-platform",
] as const;

function isChallengeResponse(status: number, body: string): boolean {
  if (status !== 403 && status !== 503) {
    return false;
  }
  return CHALLENGE_MARKERS.some((marker) => body.includes(marker));
}

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const CONCURRENCY = 16;
const TIMEOUT_MS = 10_000;

interface Candidate {
  readonly domain: string;
  readonly aliases: string[];
  readonly javaFile: string;
}

interface CensusEntry {
  readonly domain: string;
  readonly aliases: string[];
  readonly javaFile: string;
  readonly alive: boolean;
  readonly fingerprint: boolean;
  readonly reason: string;
  readonly movedTo?: string;
}

function stripJavaComments(src: string): string {
  return src.replace(/"(?:\\.|[^"\\])*"|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (match) =>
    match.startsWith('"') ? match : "",
  );
}

function extractStringLiterals(block: string): string[] {
  const out: string[] = [];
  const regex = /"((?:\\.|[^"\\])*)"/g;
  for (let match = regex.exec(block); match !== null; match = regex.exec(block)) {
    const value = match[1]?.trim().toLowerCase();
    if (value) {
      out.push(value);
    }
  }
  return out;
}

function extractDomainsFromJava(src: string, javaFile: string): Candidate[] {
  const clean = stripJavaComments(src);
  const candidates: Candidate[] = [];

  const retAddRegex = /ret\.add\s*\(\s*new\s+String\s*\[\s*\]\s*\{([\s\S]*?)\}\s*\)/g;
  for (let match = retAddRegex.exec(clean); match !== null; match = retAddRegex.exec(clean)) {
    const entries = extractStringLiterals(match[1] ?? "");
    const main = entries[0];
    if (main) {
      candidates.push({
        domain: main,
        aliases: entries.slice(1),
        javaFile,
      });
    }
  }
  if (candidates.length > 0) {
    return candidates;
  }

  // Fallback: @HostPlugin / @DecrypterPlugin names = { "..." }
  const namesMatch = /@(?:Host|Decrypter)Plugin\s*\([\s\S]*?names\s*=\s*\{([\s\S]*?)\}/.exec(clean);
  if (namesMatch) {
    const entries = extractStringLiterals(namesMatch[1] ?? "");
    for (const domain of entries) {
      candidates.push({ domain, aliases: [], javaFile });
    }
  }
  return candidates;
}

function scanFamilyCandidates(svnPluginsDir: string, baseClass: string): Candidate[] {
  const extendsRegex = new RegExp(`\\bextends\\s+${baseClass}\\b`);
  const byDomain = new Map<string, Candidate>();

  for (const sub of ["hoster", "decrypter"]) {
    const dir = join(svnPluginsDir, sub);
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".java")) {
        continue;
      }
      const src = readFileSync(join(dir, file), "utf8");
      if (!extendsRegex.test(src)) {
        continue;
      }
      for (const candidate of extractDomainsFromJava(src, file)) {
        if (!byDomain.has(candidate.domain)) {
          byDomain.set(candidate.domain, candidate);
        }
      }
    }
  }

  return Array.from(byDomain.values()).sort((a, b) => a.domain.localeCompare(b.domain));
}

async function lookupWithTimeout(domain: string): Promise<"ok" | "dns" | "timeout"> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const result = await Promise.race<"ok" | "timeout">([
      lookup(domain).then(() => "ok"),
      new Promise<"timeout">((res) => {
        timer = setTimeout(() => res("timeout"), TIMEOUT_MS);
      }),
    ]);
    return result;
  } catch {
    return "dns";
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function stripWww(host: string): string {
  return host.toLowerCase().replace(/^www\./, "");
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return (
    err.name === "TimeoutError" ||
    err.name === "AbortError" ||
    err.message.toLowerCase().includes("timed out")
  );
}

async function checkCandidate(candidate: Candidate, fingerprint: RegExp): Promise<CensusEntry> {
  const dnsResult = await lookupWithTimeout(candidate.domain);
  if (dnsResult !== "ok") {
    return {
      domain: candidate.domain,
      aliases: candidate.aliases,
      javaFile: candidate.javaFile,
      alive: false,
      fingerprint: false,
      reason: dnsResult,
    };
  }

  let response: Response;
  let body: string;
  try {
    response = await fetch(`https://${candidate.domain}/`, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.text();
  } catch (err) {
    const reason = isTimeoutError(err) ? "timeout" : "http-0";
    return {
      domain: candidate.domain,
      aliases: candidate.aliases,
      javaFile: candidate.javaFile,
      alive: false,
      fingerprint: false,
      reason,
    };
  }

  let movedTo: string | undefined;
  try {
    const finalHost = new URL(response.url).hostname.toLowerCase();
    if (finalHost && stripWww(finalHost) !== stripWww(candidate.domain)) {
      movedTo = finalHost;
    }
  } catch {
    // Ignore unparseable final URL.
  }

  const hasChallenge = isChallengeResponse(response.status, body);
  if (hasChallenge) {
    return {
      domain: candidate.domain,
      aliases: candidate.aliases,
      javaFile: candidate.javaFile,
      alive: true,
      fingerprint: false,
      reason: "challenge",
      ...(movedTo ? { movedTo } : {}),
    };
  }

  if (response.status >= 400) {
    return {
      domain: candidate.domain,
      aliases: candidate.aliases,
      javaFile: candidate.javaFile,
      alive: false,
      fingerprint: false,
      reason: `http-${response.status}`,
      ...(movedTo ? { movedTo } : {}),
    };
  }

  const matched = fingerprint.test(body);
  return {
    domain: candidate.domain,
    aliases: candidate.aliases,
    javaFile: candidate.javaFile,
    alive: true,
    fingerprint: matched,
    reason: matched ? "ok" : "no-fingerprint",
    ...(movedTo ? { movedTo } : {}),
  };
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

function isFamily(value: string | undefined): value is Family {
  return value !== undefined && Object.hasOwn(FAMILIES, value);
}

type PluginKind = "hoster" | "decrypter";

type ExclusionReason =
  | "usenet"
  | "captcha-solver"
  | "multihoster"
  | "account-only"
  | "no-domain"
  | "ytdlp"
  | "catalog"
  | "template";

const EXCLUSION_REASONS: readonly ExclusionReason[] = [
  "usenet",
  "captcha-solver",
  "multihoster",
  "account-only",
  "no-domain",
  "ytdlp",
  "catalog",
  "template",
];

const STANDALONE_EXTENDS_REGEX =
  /\bextends\s+(?:PluginForHost|PluginForDecrypt|antiDDoSForHost|antiDDoSForDecrypt)\b/;

const WAVE5_HOSTS = [
  "pixeldrain",
  "bunkr",
  "cyberdrop",
  "cyberfile",
  "fileditch",
  "filester",
  "mega.nz",
  "mega.co.nz",
  "saint",
  "turbo.cr",
] as const;

const TRANCO_ZIP_URL = "https://tranco-list.eu/top-1m.csv.zip";

interface StandaloneCandidate extends Candidate {
  readonly kind: PluginKind;
  readonly excluded?: ExclusionReason;
}

interface StandaloneEntry {
  readonly domain: string;
  readonly aliases: string[];
  readonly kind: PluginKind;
  readonly javaFile: string;
  readonly excluded?: ExclusionReason;
  readonly alive?: boolean;
  readonly reason?: string;
  readonly movedTo?: string;
  readonly rank: number | null;
}

interface StandaloneLiveness {
  readonly alive: boolean;
  readonly reason: string;
  readonly movedTo?: string;
}

function matchesWave5Host(domain: string): boolean {
  const bare = stripWww(domain);
  for (const host of WAVE5_HOSTS) {
    if (host.includes(".")) {
      if (bare === host || bare.endsWith(`.${host}`)) {
        return true;
      }
    } else if (
      bare.startsWith(`${host}.`) ||
      bare.includes(`.${host}.`) ||
      (host === "saint" && /^saint\d+\./.test(bare)) ||
      (host === "bunkr" && /^bunkr+\./.test(bare)) ||
      (host === "fileditch" && bare.startsWith("fileditch"))
    ) {
      return true;
    }
  }
  return false;
}

function loadYtdlpDomains(censusDir: string): Set<string> {
  const text = readFileSync(join(censusDir, "ytdlp-domains.txt"), "utf8");
  const domains = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim().toLowerCase();
    if (trimmed) {
      domains.add(trimmed);
    }
  }
  return domains;
}

function loadFamilyDomains(censusDir: string): {
  catalogDomains: Set<string>;
  templateDomains: Set<string>;
} {
  const catalogDomains = new Set<string>();
  const templateDomains = new Set<string>();
  let files: string[];
  try {
    files = readdirSync(censusDir);
  } catch {
    return { catalogDomains, templateDomains };
  }
  for (const file of files) {
    if (!file.endsWith(".json") || file === "standalone.json") {
      continue;
    }
    const entries = JSON.parse(readFileSync(join(censusDir, file), "utf8")) as CensusEntry[];
    for (const entry of entries) {
      for (const d of [entry.domain, ...entry.aliases]) {
        const norm = d.toLowerCase();
        templateDomains.add(norm);
        if (entry.reason === "ok") {
          catalogDomains.add(norm);
        }
      }
    }
  }
  return { catalogDomains, templateDomains };
}

function classifyExclusion(
  cleanSrc: string,
  candidate: Candidate,
  kind: PluginKind,
  ytdlpDomains: ReadonlySet<string>,
  catalogDomains: ReadonlySet<string>,
  templateDomains: ReadonlySet<string>,
): ExclusionReason | undefined {
  if (/Use[nN]et/.test(cleanSrc) || /\bextends\s+\w*usenet\w*/i.test(cleanSrc)) {
    return "usenet";
  }
  if (cleanSrc.includes("abstractPluginForCaptchaSolver") || cleanSrc.includes("CaptchaSolver")) {
    return "captcha-solver";
  }
  if (cleanSrc.includes("MultiHosterManagement") || 1 + candidate.aliases.length > 30) {
    return "multihoster";
  }
  if (
    kind === "hoster" &&
    cleanSrc.includes("AccountRequiredException") &&
    !cleanSrc.includes("handleFree") &&
    !cleanSrc.includes("doFree") &&
    !cleanSrc.includes("handleDownload(final DownloadLink")
  ) {
    return "account-only";
  }
  if (!candidate.domain.includes(".")) {
    return "no-domain";
  }
  const allDomains = [candidate.domain, ...candidate.aliases];
  if (allDomains.some((d) => ytdlpDomains.has(d) || ytdlpDomains.has(stripWww(d)))) {
    return "ytdlp";
  }
  if (
    allDomains.some(
      (d) => catalogDomains.has(d) || catalogDomains.has(stripWww(d)) || matchesWave5Host(d),
    )
  ) {
    return "catalog";
  }
  if (allDomains.some((d) => templateDomains.has(d) || templateDomains.has(stripWww(d)))) {
    return "template";
  }
  return undefined;
}

function scanStandaloneCandidates(
  svnPluginsDir: string,
  ytdlpDomains: ReadonlySet<string>,
  catalogDomains: ReadonlySet<string>,
  templateDomains: ReadonlySet<string>,
): StandaloneCandidate[] {
  const byKey = new Map<string, StandaloneCandidate>();

  for (const kind of ["hoster", "decrypter"] as const) {
    const dir = join(svnPluginsDir, kind);
    let files: string[];
    try {
      files = readdirSync(dir);
    } catch {
      continue;
    }
    for (const file of files) {
      if (!file.endsWith(".java")) {
        continue;
      }
      const src = readFileSync(join(dir, file), "utf8");
      if (!STANDALONE_EXTENDS_REGEX.test(src)) {
        continue;
      }
      const clean = stripJavaComments(src);
      for (const candidate of extractDomainsFromJava(src, file)) {
        const key = `${kind}:${candidate.domain}`;
        if (byKey.has(key)) {
          continue;
        }
        const excluded = classifyExclusion(
          clean,
          candidate,
          kind,
          ytdlpDomains,
          catalogDomains,
          templateDomains,
        );
        byKey.set(key, {
          ...candidate,
          kind,
          ...(excluded ? { excluded } : {}),
        });
      }
    }
  }

  return Array.from(byKey.values());
}

async function loadTrancoRanks(censusDir: string): Promise<Map<string, number>> {
  const cacheDir = join(censusDir, ".cache");
  const csvPath = join(cacheDir, "top-1m.csv");
  if (!existsSync(csvPath)) {
    mkdirSync(cacheDir, { recursive: true });
    const zipPath = join(cacheDir, "top-1m.csv.zip");
    const response = await fetch(TRANCO_ZIP_URL, {
      headers: { "User-Agent": USER_AGENT },
      signal: AbortSignal.timeout(60_000),
    });
    if (!response.ok) {
      throw new Error(`Failed to download Tranco list: HTTP ${response.status}`);
    }
    writeFileSync(zipPath, new Uint8Array(await response.arrayBuffer()));
    const proc = Bun.spawn(["tar", "-xf", zipPath, "-C", cacheDir], {
      stdout: "pipe",
      stderr: "pipe",
    });
    const exitCode = await proc.exited;
    if (exitCode !== 0) {
      const stderr = await new Response(proc.stderr).text();
      throw new Error(`tar -xf failed (exit ${exitCode}): ${stderr.trim()}`);
    }
  }

  const ranks = new Map<string, number>();
  const text = readFileSync(csvPath, "utf8");
  for (const line of text.split(/\r?\n/)) {
    const comma = line.indexOf(",");
    if (comma <= 0) {
      continue;
    }
    const rank = Number.parseInt(line.slice(0, comma), 10);
    const domain = line
      .slice(comma + 1)
      .trim()
      .toLowerCase();
    if (domain && !Number.isNaN(rank)) {
      ranks.set(domain, rank);
    }
  }
  return ranks;
}

function bestRank(candidate: Candidate, tranco: ReadonlyMap<string, number>): number | null {
  let best: number | null = null;
  for (const d of [candidate.domain, ...candidate.aliases]) {
    const rank = tranco.get(d) ?? tranco.get(stripWww(d));
    if (rank !== undefined && (best === null || rank < best)) {
      best = rank;
    }
  }
  return best;
}

async function checkStandaloneDomain(domain: string): Promise<StandaloneLiveness> {
  const dnsResult = await lookupWithTimeout(domain);
  if (dnsResult !== "ok") {
    return { alive: false, reason: dnsResult };
  }

  let response: Response;
  let body: string;
  try {
    response = await fetch(`https://${domain}/`, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    body = await response.text();
  } catch (err) {
    const reason = isTimeoutError(err) ? "timeout" : "http-0";
    return { alive: false, reason };
  }

  let movedTo: string | undefined;
  try {
    const finalHost = new URL(response.url).hostname.toLowerCase();
    if (finalHost && stripWww(finalHost) !== stripWww(domain)) {
      movedTo = finalHost;
    }
  } catch {
    // Ignore unparseable final URL.
  }

  const hasChallenge = isChallengeResponse(response.status, body);
  if (hasChallenge) {
    return {
      alive: true,
      reason: "challenge",
      ...(movedTo ? { movedTo } : {}),
    };
  }

  if (response.status < 400 || response.status === 401 || response.status === 403) {
    return {
      alive: true,
      reason: "ok",
      ...(movedTo ? { movedTo } : {}),
    };
  }

  return {
    alive: false,
    reason: `http-${response.status}`,
    ...(movedTo ? { movedTo } : {}),
  };
}

function compareStandaloneEntries(a: StandaloneEntry, b: StandaloneEntry): number {
  const aOk = a.reason === "ok";
  const bOk = b.reason === "ok";
  if (aOk !== bOk) {
    return aOk ? -1 : 1;
  }
  if (aOk) {
    if (a.rank !== null && b.rank !== null && a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    if (a.rank !== null && b.rank === null) {
      return -1;
    }
    if (a.rank === null && b.rank !== null) {
      return 1;
    }
  }
  return (
    a.domain.localeCompare(b.domain) ||
    a.kind.localeCompare(b.kind) ||
    a.javaFile.localeCompare(b.javaFile)
  );
}

async function runStandalone(pluginsDir: string, svnPluginsDir: string): Promise<void> {
  const censusDir = join(pluginsDir, "census");
  mkdirSync(censusDir, { recursive: true });

  const ytdlpDomains = loadYtdlpDomains(censusDir);
  const { catalogDomains, templateDomains } = loadFamilyDomains(censusDir);
  const candidates = scanStandaloneCandidates(
    svnPluginsDir,
    ytdlpDomains,
    catalogDomains,
    templateDomains,
  );
  const tranco = await loadTrancoRanks(censusDir);

  const livenessCache = new Map<string, Promise<StandaloneLiveness>>();
  const checkCached = (domain: string): Promise<StandaloneLiveness> => {
    const cached = livenessCache.get(domain);
    if (cached) {
      return cached;
    }
    const promise = checkStandaloneDomain(domain);
    livenessCache.set(domain, promise);
    return promise;
  };

  const toCheck = candidates.filter((c) => c.excluded === undefined);
  const checkedEntries = await runPool(toCheck, CONCURRENCY, async (candidate) => {
    const liveness = await checkCached(candidate.domain);
    const entry: StandaloneEntry = {
      domain: candidate.domain,
      aliases: candidate.aliases,
      kind: candidate.kind,
      javaFile: candidate.javaFile,
      alive: liveness.alive,
      reason: liveness.reason,
      ...(liveness.movedTo ? { movedTo: liveness.movedTo } : {}),
      rank: bestRank(candidate, tranco),
    };
    return entry;
  });

  const excludedEntries: StandaloneEntry[] = candidates
    .filter((c) => c.excluded !== undefined)
    .map((candidate) => ({
      domain: candidate.domain,
      aliases: candidate.aliases,
      kind: candidate.kind,
      javaFile: candidate.javaFile,
      excluded: candidate.excluded,
      rank: bestRank(candidate, tranco),
    }));

  const results = [...checkedEntries, ...excludedEntries].sort(compareStandaloneEntries);
  const outPath = join(censusDir, "standalone.json");
  writeFileSync(outPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");

  const exclusionCounts: Record<ExclusionReason, number> = {
    usenet: 0,
    "captcha-solver": 0,
    multihoster: 0,
    "account-only": 0,
    "no-domain": 0,
    ytdlp: 0,
    catalog: 0,
    template: 0,
  };
  let ok = 0;
  let okWithin100k = 0;
  let dns = 0;
  let http = 0;
  let timeout = 0;
  let challenge = 0;

  for (const entry of results) {
    if (entry.excluded) {
      exclusionCounts[entry.excluded] += 1;
    } else if (entry.reason === "ok") {
      ok += 1;
      if (entry.rank !== null && entry.rank <= 100_000) {
        okWithin100k += 1;
      }
    } else if (entry.reason === "dns") {
      dns += 1;
    } else if (entry.reason?.startsWith("http-")) {
      http += 1;
    } else if (entry.reason === "timeout") {
      timeout += 1;
    } else if (entry.reason === "challenge") {
      challenge += 1;
    }
  }

  const excludedSummary = EXCLUSION_REASONS.map((r) => `${r}=${exclusionCounts[r]}`).join(" ");
  console.log(
    `standalone: ${results.length} total / excluded: ${excludedSummary} / ${ok} ok (${okWithin100k} <=100k) / ${dns} dns / ${http} http / ${timeout} timeout / ${challenge} challenge`,
  );
}

async function main(): Promise<void> {
  const arg = process.argv[2];
  const pluginsDir = resolve(import.meta.dir, "..");
  const svnPluginsDir = resolve(pluginsDir, "../../svn_trunk/src/jd/plugins");

  if (arg === "standalone") {
    await runStandalone(pluginsDir, svnPluginsDir);
    return;
  }

  if (!isFamily(arg)) {
    console.error("Usage: bun scripts/census.ts <yetishare|xfilesharing|kvs|adlinkfly|standalone>");
    process.exit(1);
  }

  const config = FAMILIES[arg];
  const candidates = scanFamilyCandidates(svnPluginsDir, config.baseClass);

  const results = await runPool(candidates, CONCURRENCY, (candidate) =>
    checkCandidate(candidate, config.fingerprint),
  );
  results.sort((a, b) => a.domain.localeCompare(b.domain));

  const outDir = join(pluginsDir, "census");
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `${arg}.json`);
  writeFileSync(outPath, `${JSON.stringify(results, null, 2)}\n`, "utf8");

  let ok = 0;
  let dns = 0;
  let http = 0;
  let timeout = 0;
  let noFingerprint = 0;
  let challenge = 0;
  for (const entry of results) {
    if (entry.reason === "ok") {
      ok += 1;
    } else if (entry.reason === "dns") {
      dns += 1;
    } else if (entry.reason.startsWith("http-")) {
      http += 1;
    } else if (entry.reason === "timeout") {
      timeout += 1;
    } else if (entry.reason === "no-fingerprint") {
      noFingerprint += 1;
    } else if (entry.reason === "challenge") {
      challenge += 1;
    }
  }

  console.log(
    `${arg}: ${results.length} total / ${ok} ok / ${dns} dns / ${http} http / ${timeout} timeout / ${noFingerprint} no-fingerprint / ${challenge} challenge`,
  );
}

await main();
