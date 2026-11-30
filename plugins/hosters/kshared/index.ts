import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?kshared\\.com/file/([A-Za-z0-9]+)(?:/.*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const BASE = "https://www.kshared.com";
const TOKEN_RE = /hash\s*:\s*"([^"]+)"/i;
const TICKET_RE = /window\.___ha="(ey[^"]+)"/i;
const SITEKEY_RE = /sitekey\s*:\s*"([^"]+)"/i;

interface FileInfo {
  readonly name?: string;
  readonly size?: number;
  readonly locked?: string;
  readonly hasPassword?: boolean;
}

interface FileInfoResponse {
  readonly error?: boolean;
  readonly reason?: string;
  readonly file?: FileInfo;
}

interface LinkResponse {
  readonly error?: boolean;
  readonly reason?: string;
  readonly link?: string;
}

interface PageContext {
  readonly fid: string;
  readonly token: string;
  readonly pageUrl: string;
  readonly info: FileInfo;
}

function checkErrors(payload: { readonly error?: boolean; readonly reason?: string }): void {
  if (payload.error !== true) {
    return;
  }
  const reason = (payload.reason ?? "").toLowerCase();
  if (reason === "notfound") {
    throw new Error("file not found on kshared");
  }
  if (reason === "bandwidth") {
    throw new Error("kshared bandwidth limit reached");
  }
  if (reason === "dlreached") {
    throw new Error("kshared free download limit reached");
  }
  throw new Error(`kshared API error: ${payload.reason ?? "unknown"}`);
}

function parsePayload<T extends { readonly error?: boolean }>(text: string, label: string): T {
  try {
    return parseJsonObject<T>(text, label);
  } catch {
    // The API answers offline files with truncated JSON.
    throw new Error("file not found on kshared");
  }
}

function apiHeaders(token: string, referer: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    Authorization: `Bearer ${token}`,
    Origin: BASE,
    Referer: referer,
  };
}

async function loadInfo(ctx: HostContext, url: string): Promise<PageContext> {
  const fid = URL_RE.exec(url)?.[1];
  if (!fid) {
    throw new Error("invalid kshared url");
  }
  const pageUrl = `${BASE}/file/${fid}`;
  const page = await ctx.http.fetch(pageUrl);
  if (isChallenge(page)) {
    throw blockedError();
  }
  if (page.status === 404 || page.status === 410) {
    throw new Error("file not found on kshared");
  }
  if (page.status < 200 || page.status >= 300) {
    throw new Error(`kshared returned HTTP ${page.status}`);
  }
  const token = TICKET_RE.exec(page.text)?.[1] ?? TOKEN_RE.exec(page.text)?.[1];
  if (!token) {
    throw new Error("kshared page token not found");
  }
  const infoResp = await ctx.http.fetch(`${BASE}/v1/drive/get_download`, {
    method: "POST",
    headers: apiHeaders(token, pageUrl),
    body: JSON.stringify({ fileid: fid }),
  });
  if (isChallenge(infoResp)) {
    throw blockedError();
  }
  const payload = parsePayload<FileInfoResponse>(infoResp.text, "kshared file info");
  checkErrors(payload);
  if (!payload.file) {
    throw new Error("file not found on kshared");
  }
  return { fid, token, pageUrl, info: payload.file };
}

export default defineHosterPlugin({
  manifest: {
    id: "kshared",
    name: "Kshared",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    let page: PageContext;
    try {
      page = await loadInfo(ctx, url);
    } catch (error) {
      if (error instanceof Error && error.message === "file not found on kshared") {
        return { state: "offline" };
      }
      throw error;
    }
    return {
      state: "online",
      filename: page.info.name,
      sizeBytes: typeof page.info.size === "number" ? page.info.size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const page = await loadInfo(ctx, url);
    if (page.info.locked === "premium") {
      throw new Error("kshared file requires a premium account");
    }
    if (page.info.hasPassword) {
      throw new Error("kshared file is password protected");
    }
    const script = await ctx.http.fetch(`${BASE}/zuz-assets/themes/drive/js/bct.js`, {
      headers: { Referer: page.pageUrl },
    });
    if (isChallenge(script)) {
      throw blockedError();
    }
    if (script.status < 200 || script.status >= 300) {
      throw new Error(`kshared captcha script returned HTTP ${script.status}`);
    }
    const siteKey = SITEKEY_RE.exec(script.text)?.[1];
    if (!siteKey) {
      throw new Error("kshared captcha site key not found");
    }
    const token = await ctx.captcha.solve({
      kind: "token",
      provider: "recaptcha",
      siteKey,
      pageUrl: page.pageUrl,
    });
    const linkResp = await ctx.http.fetch(`${BASE}/v1/drive/get_download_link`, {
      method: "POST",
      headers: apiHeaders(page.token, page.pageUrl),
      body: JSON.stringify({ passw: "", fileid: page.fid, captcha: token }),
    });
    if (isChallenge(linkResp)) {
      throw blockedError();
    }
    const payload = parsePayload<LinkResponse>(linkResp.text, "kshared download link");
    checkErrors(payload);
    if (!payload.link) {
      throw new Error("kshared download link not found");
    }
    return {
      url: payload.link,
      filename: page.info.name,
      headers: { Referer: page.pageUrl },
    };
  },
});
