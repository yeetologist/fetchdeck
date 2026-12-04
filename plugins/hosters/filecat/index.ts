import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?filecat\\.net/f/([A-Za-z0-9_-]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://api.filecat.net";
const SITE = "https://filecat.net";
const CAPTCHA_SITE_KEY = "6LfFS28UAAAAAIaK3SXWYWZ_iPK-zfOr-NmZaY0f";
const MAX_WAIT_SECS = 600;

interface FileInfo {
  readonly name?: string;
  readonly size?: number;
  readonly premonly?: boolean;
}

interface DownloadTicket {
  readonly id?: number | null;
  readonly wait_sec?: number;
  readonly captcha_needed?: boolean;
  readonly link?: string;
  readonly reject_reason?: string;
  readonly reject_msg?: string;
}

async function loadInfo(ctx: HostContext, fid: string): Promise<FileInfo | null> {
  const resp = await ctx.http.fetch(`${API}/file/${fid}`, {
    headers: { Accept: "application/json, text/plain, */*" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 400 || resp.status === 404) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filecat returned HTTP ${resp.status}`);
  }
  return parseJsonObject<FileInfo>(resp.text, "filecat file");
}

function ticketBody(id: number | null, fid: string, token: string | null): string {
  return JSON.stringify({ id, file_uid: fid, captcha_token: token });
}

async function requestTicket(
  ctx: HostContext,
  fid: string,
  pageUrl: string,
  id: number | null,
  token: string | null,
): Promise<DownloadTicket> {
  const resp = await ctx.http.fetch(`${API}/dwnldreq`, {
    method: "POST",
    headers: {
      Accept: "application/json, text/plain, */*",
      "Content-Type": "application/json;charset=UTF-8",
      "X-URL": pageUrl,
    },
    body: ticketBody(id, fid, token),
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`filecat download request returned HTTP ${resp.status}`);
  }
  const ticket = parseJsonObject<DownloadTicket>(resp.text, "filecat download request");
  if (ticket.reject_reason) {
    throw new Error(`filecat refused the download: ${ticket.reject_msg ?? ticket.reject_reason}`);
  }
  return ticket;
}

async function waitRemaining(ctx: HostContext, started: number, seconds: number): Promise<void> {
  if (!Number.isFinite(seconds) || seconds <= 0) {
    return;
  }
  if (seconds > MAX_WAIT_SECS) {
    throw new Error("filecat wait time too long");
  }
  const elapsed = (Date.now() - started) / 1000;
  const remaining = Math.ceil(seconds - elapsed);
  if (remaining > 0) {
    await ctx.wait(remaining);
  }
}

export default defineHosterPlugin({
  manifest: {
    id: "filecat",
    name: "Filecat",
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
    const info = await loadInfo(ctx, fid);
    if (!info) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: info.name?.trim() || fid,
      sizeBytes: typeof info.size === "number" && info.size > 0 ? info.size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1];
    if (!fid) {
      throw new Error("invalid filecat url");
    }
    const info = await loadInfo(ctx, fid);
    if (!info) {
      throw new Error("file not found on filecat");
    }
    if (info.premonly === true) {
      throw new Error("filecat file is available to premium users only");
    }
    const filename = info.name?.trim() || fid;
    const pageUrl = `${SITE}/f/${fid}`;

    const app = await ctx.http.fetch(`${API}/app`);
    if (isChallenge(app)) {
      throw blockedError();
    }
    if (app.status < 200 || app.status >= 300) {
      throw new Error(`filecat session bootstrap returned HTTP ${app.status}`);
    }

    const started = Date.now();
    let ticket = await requestTicket(ctx, fid, pageUrl, null, null);
    const waitSecs = typeof ticket.wait_sec === "number" ? ticket.wait_sec : 0;
    if (ticket.captcha_needed === true) {
      const token = await ctx.captcha.solve({
        kind: "token",
        provider: "recaptcha",
        siteKey: CAPTCHA_SITE_KEY,
        pageUrl: `${SITE}/`,
      });
      const previousId = typeof ticket.id === "number" ? ticket.id : null;
      ticket = await requestTicket(ctx, fid, pageUrl, previousId, token);
    }
    await waitRemaining(ctx, started, waitSecs);

    const link = ticket.link;
    if (!link) {
      throw new Error("filecat returned no download link");
    }
    return {
      url: /^https?:\/\//i.test(link) ? link : `${SITE}/${link.replace(/^\/+/, "")}`,
      filename,
      headers: { Referer: pageUrl },
    };
  },
});
