import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z]+\\.)?ivoox\\.com/(?:[a-z]{2}/)?[a-z0-9\\-]+audios\\-mp3_rf_(\\d+)_\\d+\\.html";
const URL_RE = new RegExp(URL_PATTERN, "i");

type Info =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly url: string;
      readonly filename: string;
      readonly sizeBytes?: number;
    };

function metaContent(html: string, property: string): string | undefined {
  const prop = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return (
    new RegExp(
      `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*?content=["']([^"']*)["']`,
      "i",
    ).exec(html)?.[1] ??
    new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]*?(?:property|name)=["']${prop}["']`,
      "i",
    ).exec(html)?.[1]
  );
}

async function info(ctx: HostContext, url: string): Promise<Info> {
  const id = URL_RE.exec(url)?.[1];
  if (!id) {
    throw new Error("invalid ivoox url");
  }
  const resp = await ctx.http.fetch(url);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`ivoox returned HTTP ${resp.status}`);
  }
  const html = resp.text;
  let download: string | undefined;
  const official = /downloadlink'\)\.load\('([^<>"']+)'\)/.exec(html)?.[1];
  if (official) {
    const target = resolveRelativeUrl(url, official);
    if (!target) {
      throw new Error("ivoox page has an invalid download link");
    }
    const page = await ctx.http.fetch(target);
    if (page.status < 200 || page.status >= 300) {
      throw new Error(`ivoox download page returned HTTP ${page.status}`);
    }
    download = /downloadFollow\(event,'(https[^<>"]+)'\)/.exec(page.text)?.[1];
  } else {
    const listen = new RegExp(`(listen[^"']*${id}[^"']*\\.mp3)`).exec(html)?.[1];
    download = listen ? (resolveRelativeUrl(url, listen) ?? undefined) : undefined;
    // Fallback used when the page only carries the numeric file id.
    download ??= `http://files.ivoox.com/listen/${id}`;
  }
  if (!download) {
    throw new Error("ivoox audio file not found");
  }
  const rawTitle = metaContent(html, "og:title");
  const title = rawTitle
    ? decodeHtmlEntities(rawTitle)
        .trim()
        .replace(/\s+en iVoox$/, "")
    : id;
  const duration = /var audio_duration\s*=\s*'(\d+):(\d+)'/.exec(html);
  const seconds = duration ? Number(duration[1]) * 60 + Number(duration[2]) : 0;
  // iVoox serves the fallback file at 96 kbit/s.
  const sizeBytes = seconds > 0 ? Math.round((96 * 1024 * seconds) / 8) : undefined;
  return { found: true, url: download, filename: safeName(title, id, ".mp3"), sizeBytes };
}

export default defineHosterPlugin({
  manifest: {
    id: "ivoox",
    name: "iVoox",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      return { state: "offline" };
    }
    return { state: "online", filename: r.filename, sizeBytes: r.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("ivoox audio not found");
    }
    return { url: r.url, filename: r.filename };
  },
});
