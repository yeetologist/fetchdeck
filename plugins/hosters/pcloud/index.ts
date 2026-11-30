import { parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://((?:\\w+\\.)?(?:pcloud\\.com|pcloud\\.link|pc\\.cd))/publink/show\\?code=([A-Za-z0-9]+)&fileid=(\\d+)$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface PCloudDownloadResponse {
  readonly result?: number;
  readonly error?: string;
  readonly hosts?: readonly string[];
  readonly path?: string;
}

function apiDomainForHost(host: string): string {
  return /(?:^|\.)e\d*\.pcloud\.(?:com|link)$/i.test(host) ? "eapi.pcloud.com" : "api.pcloud.com";
}

async function resolvePCloudFile(
  ctx: HostContext,
  url: string,
): Promise<{ found: false } | { found: true; downloadUrl: string; filename?: string }> {
  const match = URL_RE.exec(url);
  if (!match) {
    throw new Error("invalid pcloud file url");
  }
  const host = match[1];
  const code = match[2];
  const fileId = match[3];
  const apiHost = apiDomainForHost(host);

  const resp = await ctx.http.fetch(
    `https://${apiHost}/getpublinkdownload?code=${encodeURIComponent(code)}&forcedownload=1&fileid=${encodeURIComponent(fileId)}`,
  );
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`pcloud api returned HTTP ${resp.status}`);
  }

  const data = parseJsonObject<PCloudDownloadResponse>(resp.text, "pcloud getpublinkdownload");
  if (data.result === 2258 || data.result === 1125) {
    throw new Error("pcloud file is password protected");
  }
  if (data.result === 7001 || data.result === 7002 || data.result === 7003) {
    return { found: false };
  }
  if (data.result !== 0 || !data.path || !Array.isArray(data.hosts) || data.hosts.length === 0) {
    if (data.error) {
      throw new Error(data.error);
    }
    return { found: false };
  }

  const downloadUrl = `https://${data.hosts[0]}${data.path}`;
  const rawName = data.path.split("/").pop();
  const filename = rawName ? decodeURIComponent(rawName) : undefined;
  return { found: true, downloadUrl, filename };
}

export default defineHosterPlugin({
  manifest: {
    id: "pcloud",
    name: "pCloud",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const res = await resolvePCloudFile(ctx, url);
    if (!res.found) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: res.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const res = await resolvePCloudFile(ctx, url);
    if (!res.found) {
      throw new Error("file not found on pcloud");
    }
    return {
      url: res.downloadUrl,
      filename: res.filename,
    };
  },
});
