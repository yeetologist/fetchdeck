import { parseJsonObject } from "../../lib/common.ts";
import {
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
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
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

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid filer url");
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
