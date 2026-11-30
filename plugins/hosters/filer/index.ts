import { parseJsonObject, utf8Bytes } from "../../lib/common.ts";
import { bytesToBase64 } from "../../lib/mega.ts";
import { loginOrInvalid } from "../../lib/multihost.ts";
import {
  accountError,
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?filer\\.net/(?:app\\.php/)?(?:get|dl)/([a-z0-9]{16,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://filer.net/api";
const HCAPTCHA_SITE_KEY = "45623a98-7b08-43ae-b758-c21c13024e2a";

interface StatusResponse {
  readonly code?: number;
  readonly status?: string;
  readonly data?: {
    readonly file_hash?: string;
    readonly file_name?: string;
    readonly file_size?: number;
    readonly premium_only?: boolean;
  };
}

interface ProfileResponse {
  readonly code?: number;
  readonly status?: string;
  readonly data?: {
    readonly premium?: boolean;
    readonly until?: number;
    readonly traffic_left?: number;
  };
}

interface FileResponse {
  readonly premiumOnly?: boolean;
}

interface RequestResponse {
  readonly t?: string;
  readonly wt?: number;
}

type FileInfo =
  | { readonly found: false }
  | { readonly found: true; name: string; sizeBytes?: number; premiumOnly: boolean };

/** HTTP Basic value for the API; the sandbox has no `btoa`. */
function basicAuth(username: string, password: string): string {
  return `Basic ${bytesToBase64(utf8Bytes(`${username}:${password}`))}`;
}

async function fetchProfile(ctx: HostContext, auth: string): Promise<ProfileResponse> {
  const resp = await ctx.http.fetch(`${API}/profile.json`, {
    headers: { Authorization: auth, Accept: "application/json" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  const data = parseJsonObject<ProfileResponse>(resp.text, "filer profile");
  if (data.status === "invalid credentials") {
    throw accountError("invalid", "filer.net rejected the login");
  }
  if (data.code !== 200 || !data.data) {
    throw new Error(`filer profile: ${data.status ?? data.code ?? "unknown"}`);
  }
  return data;
}

async function loadStatus(ctx: HostContext, fid: string): Promise<FileInfo> {
  const resp = await ctx.http.fetch(`${API}/status/${fid}.json`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    if (resp.text.includes("file not found")) {
      return { found: false };
    }
    throw new Error(`filer status returned HTTP ${resp.status}`);
  }
  const body = parseJsonObject<StatusResponse>(resp.text, "filer status");
  const data = body.data;
  if (!data?.file_hash || data.file_hash !== fid) {
    return { found: false };
  }
  return {
    found: true,
    name: data.file_name?.trim() || fid,
    sizeBytes: typeof data.file_size === "number" ? data.file_size : undefined,
    premiumOnly: data.premium_only === true,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "filer",
    name: "Filer.net",
    version: "0.1.1",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  // HTTP Basic login against the API; the header itself is kept as the session while paid.
  login(ctx, account) {
    return loginOrInvalid(async () => {
      const auth = basicAuth(account.username, account.password);
      const profile = await fetchProfile(ctx, auth);
      const data = profile.data ?? {};
      const premium = data.premium === true;
      return {
        valid: true,
        premium,
        expiresAt:
          premium && typeof data.until === "number" && data.until > 0
            ? data.until * 1000
            : undefined,
        trafficLeftBytes:
          premium && typeof data.traffic_left === "number" ? data.traffic_left : undefined,
        // Free accounts only mirror anonymous downloads, so they keep the free web path.
        session: premium ? auth : undefined,
      };
    });
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      return { state: "offline" };
    }
    const info = await loadStatus(ctx, fid);
    if (!info.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.name, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url, account) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid filer url");
    }
    if (account?.session !== undefined) {
      // Premium: `/api/dl` redirects to the file; the host follows it, so `finalUrl` is the link.
      const apiUrl = `${API}/dl/${fid}.json`;
      const resp = await ctx.http.fetch(apiUrl, {
        headers: { Authorization: account.session, Accept: "application/json" },
      });
      if (isChallenge(resp)) {
        throw blockedError();
      }
      if (resp.finalUrl && resp.finalUrl !== apiUrl) {
        return { url: resp.finalUrl };
      }
      let data: { readonly status?: string } | undefined;
      try {
        data = JSON.parse(resp.text) as { readonly status?: string };
      } catch {
        data = undefined;
      }
      if (data?.status === "invalid credentials") {
        throw accountError("invalid", "filer.net session is stale");
      }
      if (data?.status) {
        throw new Error(`filer download: ${data.status}`);
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`filer download returned HTTP ${resp.status}`);
      }
      throw new Error("filer download returned no link");
    }

    const info = await loadStatus(ctx, fid);
    if (!info.found) {
      throw new Error("file not found on filer.net");
    }

    const meta = await ctx.http.fetch(`${API}/file/${fid}`);
    if (isChallenge(meta)) {
      throw blockedError();
    }
    if (meta.status < 200 || meta.status >= 300) {
      throw new Error(`filer file info returned HTTP ${meta.status}`);
    }
    const details = parseJsonObject<FileResponse>(meta.text, "filer file info");
    if (details.premiumOnly === true) {
      throw new Error("filer.net file is premium only");
    }

    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "hcaptcha",
      siteKey: HCAPTCHA_SITE_KEY,
      pageUrl: `https://filer.net/get/${fid}`,
    });

    const started = await ctx.http.fetch(
      `${API}/file/request/${fid}?hCaptchaToken=${encodeURIComponent(token)}`,
    );
    if (isChallenge(started)) {
      throw blockedError();
    }
    if (started.status < 200 || started.status >= 300) {
      throw new Error(`filer request returned HTTP ${started.status}`);
    }
    const ticketInfo = parseJsonObject<RequestResponse>(started.text, "filer request");
    if (!ticketInfo.t) {
      throw new Error("filer ticket missing");
    }
    if (typeof ticketInfo.wt === "number" && ticketInfo.wt > 0) {
      await ctx.wait(ticketInfo.wt);
    }

    const download = await ctx.http.fetch(`${API}/file/download`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ticket: ticketInfo.t }),
    });
    if (isChallenge(download)) {
      throw blockedError();
    }
    if (download.status < 200 || download.status >= 300) {
      throw new Error(`filer download returned HTTP ${download.status}`);
    }
    const final = parseJsonObject<{ readonly downloadUrl?: string }>(
      download.text,
      "filer download",
    );
    if (!final.downloadUrl) {
      throw new Error("filer download url missing");
    }
    return { url: final.downloadUrl, filename: info.name };
  },
});
