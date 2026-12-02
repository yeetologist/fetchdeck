import { blockedError, type HostContext, isChallenge } from "../sdk/index.ts";
import { decodeHtmlEntities } from "./common.ts";

/** Fetches a video page; `null` means the site reported it gone (404/410). */
export async function fetchPage(
  ctx: HostContext,
  url: string,
  label: string,
  headers?: Readonly<Record<string, string>>,
): Promise<{ text: string; finalUrl: string } | null> {
  const resp = await ctx.http.fetch(url, headers ? { headers } : undefined);
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`${label} returned HTTP ${resp.status}`);
  }
  return { text: resp.text, finalUrl: resp.finalUrl };
}

/** Decodes entities and swaps characters that are invalid in filenames. */
export function safeName(title: string | undefined, fallback: string, ext: string): string {
  const base = decodeHtmlEntities((title ?? "").trim()) || fallback;
  return `${base.replace(/[\\/:*?"<>|]/g, "_").trim()}${ext}`;
}

/** Extension (with dot) of a media URL's path, or `fallback`. */
export function urlExt(url: string, fallback: string): string {
  return (
    /(\.[a-z0-9]{2,4})(?:[?#]|\/?$)/i.exec(url.replace(/\/$/, ""))?.[1]?.toLowerCase() ?? fallback
  );
}

const FLASHVAR_QUALITIES = ["2160", "1080", "720", "480", "360"];

/** Best progressive source a PornFlip/PeekVids page advertises, else the HLS master. */
export function pickFlashvarMedia(text: string): string | undefined {
  const vars = /flashvars="(.*?)"/.exec(text)?.[1];
  const src = vars ? decodeHtmlEntities(vars) : text;
  for (const q of FLASHVAR_QUALITIES) {
    const url =
      new RegExp(
        `video_vars(?:\\[video_urls\\])?\\[${q}p\\]= ?(https?://[^<>"]*?)(?:&(?!sec)|$)`,
      ).exec(src)?.[1] ??
      new RegExp(`${q}p="(https?://[^"]+)"`).exec(src)?.[1] ??
      new RegExp(`data-src${q}="(https?[^"]+)"`).exec(src)?.[1];
    if (url) return decodeHtmlEntities(url);
  }
  const hls = /source src="(https:\/\/[^"]+)" type="application\/x-mpegURL"/.exec(text)?.[1];
  return hls ? decodeHtmlEntities(hls) : undefined;
}
