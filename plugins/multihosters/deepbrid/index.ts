import {
  apiError,
  apiFetch,
  type ErrorCodes,
  form,
  loginOrInvalid,
  parseJson,
} from "../../lib/multihost.ts";
import { defineMultihostPlugin, type HostContext, type HttpResponse } from "../../sdk/index.ts";

const API = "https://www.deepbrid.com/api/v1";
// Any public host page embeds the full slug -> domains list of the marketing page.
// shortcut: domains come from marketing-page markup, not the API; switch if `/hosts` returns domains again.
const HOSTS_PAGE = "https://www.deepbrid.com/host?name=mega";

// `error` numbers from the API: 3 link/host unsupported, 9 per-hoster daily limit, 10 host maintenance.
const CODES: ErrorCodes<number> = {
  invalid: [401],
  hostDown: [3, 9, 10],
  // 8 is a short wait and 15 a proxy block: neither clears at a manual recheck.
  quota: [],
};

interface Reply {
  error?: number;
  message?: string;
}

function check<T>(resp: HttpResponse): T {
  const body = parseJson<T & Reply>(resp.text);
  const code = body?.error;
  if (body !== undefined && (code === undefined || code === 0) && resp.status < 400) {
    return body;
  }
  const mapped = code === undefined || code === 0 ? (resp.status === 401 ? 401 : undefined) : code;
  throw apiError(
    CODES,
    mapped,
    `deepbrid: ${body?.message ?? `HTTP ${resp.status}`}${mapped ? ` (${mapped})` : ""}`,
  );
}

type HostEntry = string | Record<string, string>;

/** `/hosts` answers with slugs, or (older docs) with single-entry `{domain: status}` maps. */
function enabledSlugs(entries: HostEntry[]): string[] {
  return entries.flatMap((entry) =>
    typeof entry === "string"
      ? [entry]
      : Object.entries(entry)
          .filter(([, status]) => status === "up")
          .map(([slug]) => slug),
  );
}

function domainsBySlug(ctx: HostContext, html: string): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const chip of ctx.html.select(html, "a.hoster-chip")) {
    const name = /[?&]name=([^&#]+)/.exec(chip.attrs.href ?? "")?.[1];
    if (name === undefined) {
      continue;
    }
    const domains = chip.text
      .split(",")
      .map((d) => d.trim().toLowerCase())
      .filter((d) => d.includes("."));
    map.set(name, domains);
  }
  return map;
}

export default defineMultihostPlugin({
  manifest: {
    id: "deepbrid",
    name: "Deepbrid",
    version: "0.1.0",
    kind: "multihost",
    urlPatterns: [],
  },

  // The password field holds an API key from deepbrid.com/devices.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const key = account.password;
      const user = check<{ type?: string; expiration?: string }>(
        await apiFetch(ctx, `${API}/user`, key),
      );
      const hostsResp = await apiFetch(ctx, `${API}/hosts`);
      const entries = parseJson<HostEntry[]>(hostsResp.text);
      if (hostsResp.status >= 400 || !Array.isArray(entries)) {
        throw new Error(`deepbrid: invalid hosts response (HTTP ${hostsResp.status})`);
      }
      const page = await apiFetch(ctx, HOSTS_PAGE);
      if (page.status >= 400) {
        throw new Error(`deepbrid: hosts page HTTP ${page.status}`);
      }
      const domains = domainsBySlug(ctx, page.text);
      const until = user.expiration
        ? Date.parse(`${user.expiration}T00:00:00Z`) + 86_400_000
        : Number.NaN;
      return {
        valid: true,
        premium: user.type?.toLowerCase() === "premium",
        expiresAt: Number.isFinite(until) ? until : undefined,
        hosts: [...new Set(enabledSlugs(entries).flatMap((slug) => domains.get(slug) ?? []))],
      };
    });
  },

  async resolveDownload(ctx, url, account) {
    const data = check<{ link?: string; filename?: string }>(
      await apiFetch(ctx, `${API}/generate/link`, account.password, form({ link: url })),
    );
    if (!data.link) {
      throw new Error("deepbrid: no download link in response");
    }
    return { url: data.link, filename: data.filename };
  },
});
