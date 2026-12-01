import { parseJsonObject } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?flyfile\\.app/v/([A-Za-z0-9]{10,})/?(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API_BASE = "https://api.flyfile.app/api";
const TURNSTILE_SITEKEY = "0x4AAAAAADQoQ3fUclo7VmxF";

interface VideoQuality {
  readonly status?: string;
  readonly sizeBytes?: number;
}

interface PublicFileResponse {
  readonly name?: string;
  readonly size?: number;
  readonly status?: string;
  readonly token?: string;
  readonly message?: string;
  readonly videoSettings?: {
    readonly disableDownload?: boolean;
  };
  readonly videoAsset?: {
    readonly qualities?: readonly VideoQuality[];
  };
}

interface NonceResponse {
  readonly nonce?: string;
}

interface AssignResponse {
  readonly url?: string;
  readonly token?: string;
  readonly message?: string;
}

function extractFileId(url: string): string | null {
  return URL_RE.exec(url)?.[1] ?? null;
}

function bestStreamSize(file: PublicFileResponse): number | undefined {
  let best = -1;
  for (const q of file.videoAsset?.qualities ?? []) {
    if (q.status?.toUpperCase() === "READY" && typeof q.sizeBytes === "number") {
      if (q.sizeBytes > best) {
        best = q.sizeBytes;
      }
    }
  }
  return best >= 0 ? best : undefined;
}

export default defineHosterPlugin({
  manifest: {
    id: "flyfile",
    name: "FlyFile",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid flyfile url");
    }

    const resp = await ctx.http.fetch(`${API_BASE}/public/file/${encodeURIComponent(fid)}`);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || resp.status === 410) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`flyfile api returned HTTP ${resp.status}`);
    }

    const data = parseJsonObject<PublicFileResponse>(resp.text, "flyfile file info");
    if (!data.name) {
      return { state: "offline" };
    }

    const sizeBytes = data.videoSettings?.disableDownload
      ? bestStreamSize(data)
      : typeof data.size === "number" && Number.isFinite(data.size)
        ? data.size
        : undefined;

    return {
      state: "online",
      filename: data.name.trim() || `${fid}.mp4`,
      sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const fid = extractFileId(url);
    if (!fid) {
      throw new Error("invalid flyfile url");
    }

    const infoResp = await ctx.http.fetch(`${API_BASE}/public/file/${encodeURIComponent(fid)}`);
    if (isChallenge(infoResp)) {
      throw blockedError();
    }
    if (infoResp.status === 404 || infoResp.status === 410) {
      throw new Error("file not found on flyfile");
    }
    if (infoResp.status < 200 || infoResp.status >= 300) {
      throw new Error(`flyfile api returned HTTP ${infoResp.status}`);
    }

    const info = parseJsonObject<PublicFileResponse>(infoResp.text, "flyfile file info");
    if (info.status?.toUpperCase() !== "READY") {
      throw new Error(`flyfile unexpected file status: ${info.status ?? "unknown"}`);
    }
    if (info.videoSettings?.disableDownload) {
      throw new Error("flyfile direct download is disabled");
    }

    const tokenId = info.token?.trim() || fid;
    const filename = info.name?.trim() || `${fid}.mp4`;
    const referer = `https://flyfile.app/download/${tokenId}`;

    const nonceResp = await ctx.http.fetch(`${API_BASE}/download/nonce`, {
      method: "POST",
      headers: {
        Accept: "application/json, text/plain, */*",
        Origin: "https://flyfile.app",
        Referer: referer,
      },
    });
    if (isChallenge(nonceResp)) {
      throw blockedError();
    }
    if (nonceResp.status < 200 || nonceResp.status >= 300) {
      throw new Error(`flyfile nonce returned HTTP ${nonceResp.status}`);
    }
    const nonceData = parseJsonObject<NonceResponse>(nonceResp.text, "flyfile nonce");
    if (!nonceData.nonce) {
      throw new Error("flyfile nonce missing");
    }

    const cfToken = await ctx.captcha.solve({
      kind: "token",
      provider: "turnstile",
      siteKey: TURNSTILE_SITEKEY,
      pageUrl: referer,
    });

    const assignResp = await ctx.http.fetch(
      `${API_BASE}/download/assign/${encodeURIComponent(tokenId)}`,
      {
        method: "POST",
        headers: {
          Accept: "application/json, text/plain, */*",
          "Content-Type": "application/json",
          Origin: "https://flyfile.app",
          Referer: referer,
        },
        body: JSON.stringify({
          quality: "original",
          nonce: nonceData.nonce,
          turnstileToken: cfToken,
          hasAdblock: false,
          preferNodeIp: false,
        }),
      },
    );
    if (isChallenge(assignResp)) {
      throw blockedError();
    }
    if (assignResp.status < 200 || assignResp.status >= 300) {
      throw new Error(`flyfile assign returned HTTP ${assignResp.status}`);
    }

    const assignData = parseJsonObject<AssignResponse>(assignResp.text, "flyfile assign");
    if (!assignData.url || !assignData.token) {
      throw new Error(
        assignData.message ? `flyfile: ${assignData.message}` : "flyfile download url missing",
      );
    }

    const baseHost = assignData.url.replace(/\/+$/, "");
    try {
      await ctx.http.fetch(`${baseHost}/prepare/${encodeURIComponent(assignData.token)}`);
    } catch {
      // Preparation ping is best-effort.
    }

    return {
      url: `${baseHost}/download/${encodeURIComponent(assignData.token)}`,
      filename,
      headers: { Referer: "https://flyfile.app/" },
    };
  },
});
