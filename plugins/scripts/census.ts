import { lookup } from "node:dns/promises";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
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

  const hasChallenge = CHALLENGE_MARKERS.some((marker) => body.includes(marker));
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

async function main(): Promise<void> {
  const arg = process.argv[2];
  if (!isFamily(arg)) {
    console.error("Usage: bun scripts/census.ts <yetishare|xfilesharing|kvs|adlinkfly>");
    process.exit(1);
  }

  const config = FAMILIES[arg];
  const pluginsDir = resolve(import.meta.dir, "..");
  const svnPluginsDir = resolve(pluginsDir, "../../svn_trunk/src/jd/plugins");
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
