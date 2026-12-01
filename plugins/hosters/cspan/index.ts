import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import { safeName } from "../../lib/tube.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?c\\-span\\.org/video/\\?\\d+(?:\\-\\d+)?/[a-z0-9\\-]+";
const URL_RE = new RegExp(URL_PATTERN, "i");
const AJAX = "https://www.c-span.org/assets/player/ajax-player.php";

interface AjaxFile {
  readonly path?: { readonly "#text"?: string };
}

interface AjaxPlayer {
  readonly video?: {
    readonly files?: readonly AjaxFile[];
  };
}

function metaContent(html: string, property: string): string | undefined {
  const prop = property.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(
    `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*?content=["']([^"']*)["']`,
    "i",
  ).exec(html)?.[1];
}

async function ajaxMedia(ctx: HostContext, progid: string): Promise<string | undefined> {
  const resp = await ctx.http.fetch(`${AJAX}?os=android&html5=program&id=${progid}`);
  if (resp.status < 200 || resp.status >= 300) {
    return undefined;
  }
  const data = parseJsonObject<AjaxPlayer>(resp.text, "c-span player");
  const file = data.video?.files?.[0];
  return file?.path?.["#text"];
}

type Info =
  | { readonly found: false }
  | {
      readonly found: true;
      readonly filename: string;
      readonly master: string | null;
      readonly progid: string | null;
    };

async function info(ctx: HostContext, url: string): Promise<Info> {
  if (!URL_RE.test(url)) {
    throw new Error("invalid c-span url");
  }
  const resp = await ctx.http.fetch(url.replace(/^http:\/\//i, "https://"));
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return { found: false };
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`c-span returned HTTP ${resp.status}`);
  }
  const html = resp.text;
  const rawTitle =
    metaContent(html, "og:title") ?? /\/video\/\?[^/]*\/([a-z0-9-]+)/i.exec(url)?.[1] ?? "c-span";
  const title = decodeHtmlEntities(rawTitle).trim();
  const date = /uploadDate[^0-9]{0,40}(\d{4}-\d{2}-\d{2})/i.exec(html)?.[1];
  const progid =
    /name='progid' value='(\d+)'/i.exec(html)?.[1] ??
    /"programid"\s*:\s*"?(\d+)/i.exec(html)?.[1] ??
    /\/program\/program\.(\d+)/i.exec(html)?.[1];
  const master =
    /"contentUrl":"(https?:\/\/[^"]+\.m3u8[^"]*)"/i.exec(html)?.[1] ??
    /(https?:\/\/[^/'"\s]+\/program\/program\.\d+[^'"\s<>]*\.m3u8)/i.exec(html)?.[1] ??
    null;
  return {
    found: true,
    filename: safeName(`${date ? `${date}_` : ""}${title}`, "c-span", ".mp4"),
    master,
    progid: progid ?? null,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "cspan",
    name: "C-SPAN",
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
    return r.found ? { state: "online", filename: r.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const r = await info(ctx, url);
    if (!r.found) {
      throw new Error("c-span video not found");
    }
    const master = r.master ?? (r.progid ? await ajaxMedia(ctx, r.progid) : undefined);
    if (!master) {
      throw new Error("c-span video has no stream");
    }
    return { url: master, filename: r.filename, hls: !/\.m3u8(?:$|\?)/i.test(master) };
  },
});
