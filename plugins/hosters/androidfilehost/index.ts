import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?androidfilehost\\.com/\\?fid=(\\d+)(?:&.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface MirrorEntry {
  readonly url?: string;
}

interface MirrorsResponse {
  readonly MIRRORS?: readonly MirrorEntry[];
}

async function probeFile(ctx: HostContext, url: string) {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true as const };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(`https://androidfilehost.com/?fid=${fid}`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    />file not found|404 not found/i.test(resp.text) ||
    (/<h3>access denied<\/h3>/i.test(resp.text) &&
      /you don't have permission to access this folder\./i.test(resp.text))
  ) {
    return { offline: true as const };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`androidfilehost.com returned HTTP ${resp.status}`);
  }

  const rawName = /id="filename"\s+value="([^<>"]*?)"/i.exec(resp.text)?.[1];
  const rawSize = /name="file_size"\s+id="file_size"\s+value="(\d+)"/i.exec(resp.text)?.[1];
  if (!rawName || !rawSize) {
    throw new Error("androidfilehost.com file metadata missing");
  }
  const filename = decodeHtmlEntities(rawName).trim();
  const sizeBytes = Number.parseInt(rawSize, 10);

  return {
    offline: false as const,
    fid,
    filename,
    sizeBytes: Number.isFinite(sizeBytes) && sizeBytes > 0 ? sizeBytes : undefined,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "androidfilehost",
    name: "AndroidFileHost",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeFile(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
      sizeBytes: probed.sizeBytes,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeFile(ctx, url);
    if (probed.offline) {
      throw new Error("androidfilehost.com file not found");
    }

    const xhrHeaders = {
      Accept: "*/*",
      "X-MOD-SBB-CTYPE": "xhr",
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
    };

    await ctx.http.fetch("https://androidfilehost.com/libs/otf/checks.otf.php", {
      method: "POST",
      headers: xhrHeaders,
      body: "w=waitingtime",
    });

    const mirrorResp = await ctx.http.fetch(
      "https://androidfilehost.com/libs/otf/mirrors.otf.php",
      {
        method: "POST",
        headers: xhrHeaders,
        body: `submit=submit&action=getdownloadmirrors&fid=${encodeURIComponent(probed.fid)}`,
      },
    );
    if (isChallenge(mirrorResp)) {
      throw blockedError();
    }
    if (mirrorResp.status < 200 || mirrorResp.status >= 300) {
      throw new Error(`androidfilehost.com mirrors API returned HTTP ${mirrorResp.status}`);
    }

    const parsed = parseJsonObject<MirrorsResponse>(mirrorResp.text, "androidfilehost mirrors");
    for (const mirror of parsed.MIRRORS ?? []) {
      const candidate = mirror.url?.replace(/\\\//g, "/").trim();
      if (!candidate || !/^https?:\/\//i.test(candidate)) {
        continue;
      }
      const head = await ctx.http.fetch(candidate, { method: "HEAD" });
      if (head.status >= 200 && head.status < 300) {
        return {
          url: candidate,
          filename: probed.filename,
        };
      }
    }

    throw new Error("androidfilehost.com: no working mirrors found");
  },
});
