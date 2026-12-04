import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?furaffinity\\.net/view/(\\d+)(?:/.*)?(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

type ProbeResult =
  | { readonly offline: true }
  | {
      readonly offline: false;
      readonly fid: string;
      readonly gatedReason?: string;
      readonly downloadUrl?: string;
      readonly filename: string;
    };

function extractFilenameFromUrl(rawUrl: string): string | undefined {
  const clean = rawUrl.split(/[?#]/)[0];
  const last = clean.slice(clean.lastIndexOf("/") + 1);
  if (!last) {
    return undefined;
  }
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

async function probeSubmission(ctx: HostContext, url: string): Promise<ProbeResult> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true };
  }
  const fid = match[1];
  const resp = await ctx.http.fetch(`https://www.furaffinity.net/view/${fid}/`);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 503) {
    throw new Error("furaffinity temporarily unavailable (HTTP 503)");
  }
  if (
    resp.status === 404 ||
    resp.status === 410 ||
    !resp.finalUrl.includes(fid) ||
    /<(?:title|h2)>\s*System Error/i.test(resp.text)
  ) {
    return { offline: true };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`furaffinity returned HTTP ${resp.status}`);
  }

  if (
    />\s*The owner of this page has elected to make it available to registered users only/i.test(
      resp.text,
    )
  ) {
    return {
      offline: false,
      fid,
      gatedReason: "furaffinity submission requires an account",
      filename: `${fid}.jpg`,
    };
  }
  if (
    />\s*This submission contains Mature or Adult content|>\s*This content is rated Mature or Adult/i.test(
      resp.text,
    )
  ) {
    return {
      offline: false,
      fid,
      gatedReason: "furaffinity submission is marked Mature or Adult",
      filename: `${fid}.jpg`,
    };
  }

  const rawLink =
    /class=["']download fullsize["'][^>]*>\s*<a\s+href=["']([^"']+)["']/i.exec(resp.text)?.[1] ??
    /data-fullview-src=["']([^"']+)["']/i.exec(resp.text)?.[1] ??
    /["']([^"']+\/download\/[^"']+)["']/i.exec(resp.text)?.[1];

  const downloadUrl = rawLink
    ? (resolveRelativeUrl("https://www.furaffinity.net/", decodeHtmlEntities(rawLink)) ?? undefined)
    : undefined;
  const filename = (downloadUrl && extractFilenameFromUrl(downloadUrl)) || `${fid}.jpg`;

  return {
    offline: false,
    fid,
    downloadUrl,
    filename,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "furaffinity",
    name: "FurAffinity",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeSubmission(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.filename,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeSubmission(ctx, url);
    if (probed.offline) {
      throw new Error("furaffinity submission not found");
    }
    if (probed.gatedReason) {
      throw new Error(probed.gatedReason);
    }
    if (!probed.downloadUrl) {
      throw new Error("furaffinity download link not found");
    }
    return {
      url: probed.downloadUrl,
      filename: probed.filename,
    };
  },
});
