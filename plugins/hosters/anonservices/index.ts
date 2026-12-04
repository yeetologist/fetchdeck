import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:www\\.)?anon\\.services/(?:download|file)/([A-Fa-f0-9-]{32,})(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const API = "https://anon.services/api";
const SITE = "https://anon.services";

interface FileInfo {
  readonly filename?: string;
  readonly size?: number;
  readonly banned?: boolean;
  readonly deleted?: boolean;
  readonly msg?: string;
}

type Loaded =
  | { readonly state: "missing" }
  | { readonly state: "password" }
  | { readonly state: "ok"; readonly name: string; readonly sizeBytes?: number };

async function loadInfo(ctx: HostContext, fid: string): Promise<Loaded> {
  const resp = await ctx.http.fetch(`${API}/files/${fid}`, {
    headers: { Accept: "application/json, text/plain, */*" },
  });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { state: "missing" };
  }
  if (resp.status === 403) {
    return { state: "password" };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`anon.services returned HTTP ${resp.status}`);
  }
  const info = parseJsonObject<FileInfo>(resp.text, "anon.services file");
  if (info.msg) {
    throw new Error(`anon.services: ${info.msg}`);
  }
  if (info.banned === true || info.deleted === true) {
    return { state: "missing" };
  }
  return {
    state: "ok",
    name: info.filename?.trim() || fid,
    sizeBytes: typeof info.size === "number" && info.size > 0 ? info.size : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "anonservices",
    name: "Anon.Services",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const fid = URL_RE.exec(url)?.[1]?.toLowerCase();
    if (!fid) {
      return { state: "offline" };
    }
    const info = await loadInfo(ctx, fid);
    if (info.state === "missing") {
      return { state: "offline" };
    }
    if (info.state === "password") {
      return { state: "online" };
    }
    return { state: "online", filename: info.name, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const fid = URL_RE.exec(url)?.[1]?.toLowerCase();
    if (!fid) {
      throw new Error("invalid anon.services url");
    }
    const info = await loadInfo(ctx, fid);
    if (info.state === "missing") {
      throw new Error("file not found on anon.services");
    }
    if (info.state === "password") {
      throw new Error("anon.services file is password protected");
    }
    return {
      url: `${SITE}/download/${fid}`,
      filename: info.name,
      headers: { Referer: `${SITE}/file/${fid}` },
    };
  },
});
