import { decodeHtmlEntities, resolveRelativeUrl } from "../../lib/common.ts";
import { defineHosterPlugin, type HostContext } from "../../sdk/index.ts";

const VIDEO_RE = /^https?:\/\/(?:www\.)?streamable\.com\/([A-Za-z0-9_-]+)(?:[/?#].*)?$/i;
const RESERVED = new Set([
  "about",
  "admin",
  "blog",
  "contact",
  "dmca",
  "embed",
  "faq",
  "login",
  "privacy",
  "signup",
  "terms",
]);

interface VideoInfo {
  readonly title: string;
  readonly url: string;
  readonly sizeBytes?: number;
}

function findMap(
  value: unknown,
  predicate: (map: Record<string, unknown>) => boolean,
): Record<string, unknown> | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findMap(item, predicate);
      if (found) {
        return found;
      }
    }
    return null;
  }
  if (value === null || typeof value !== "object") {
    return null;
  }
  const map = value as Record<string, unknown>;
  if (predicate(map)) {
    return map;
  }
  for (const child of Object.values(map)) {
    const found = findMap(child, predicate);
    if (found) {
      return found;
    }
  }
  return null;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

async function readVideo(ctx: HostContext, url: string): Promise<VideoInfo | null> {
  const resp = await ctx.http.fetch(url);
  if (resp.status === 404 || resp.status === 410) {
    return null;
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`streamable page returned HTTP ${resp.status}`);
  }
  let structured: Record<string, unknown> | null = null;
  let legacy: Record<string, unknown> | null = null;
  const ldJson = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/i.exec(
    resp.text,
  )?.[1];
  if (ldJson) {
    const data = parseJson(ldJson);
    if (data !== null && typeof data === "object" && !Array.isArray(data)) {
      legacy = data as Record<string, unknown>;
    }
  }
  for (const match of resp.text.matchAll(
    /<script>self\.__next_f\.push\(([\s\S]*?)\)<\/script>/gi,
  )) {
    const chunk = parseJson(match[1]);
    if (!Array.isArray(chunk)) {
      continue;
    }
    for (const item of chunk) {
      if (typeof item !== "string") {
        continue;
      }
      const payload = item.replace(/^f:/, "");
      if (!payload.startsWith("{") && !payload.startsWith("[")) {
        continue;
      }
      const parsed = parseJson(payload);
      structured ??= findMap(
        parsed,
        (map) => map.shortcode !== undefined && map.width !== undefined,
      );
      legacy ??= findMap(parsed, (map) => map["@context"] !== undefined);
    }
  }
  if (!structured && !legacy) {
    return null;
  }
  if (structured) {
    const files = structured.files as Record<string, unknown> | undefined;
    const mp4 = files?.mp4 as Record<string, unknown> | undefined;
    if (!mp4 || typeof mp4.url !== "string") {
      return null;
    }
    const size = typeof mp4.size === "number" ? mp4.size : 0;
    const title = decodeHtmlEntities(String(structured.title ?? "")).replace(
      / \| Streamable$/i,
      "",
    );
    const resolved = resolveRelativeUrl(url, mp4.url) ?? mp4.url;
    return {
      title: `${title.trim() || structured.shortcode}.mp4`,
      url: resolved,
      sizeBytes: size > 0 ? size : undefined,
    };
  }
  const name = decodeHtmlEntities(String(legacy?.name ?? "")).replace(/ \| Streamable$/i, "");
  const contentUrl = legacy?.contentUrl;
  if (typeof contentUrl !== "string") {
    return null;
  }
  return {
    title: `${name.trim() || "video"}.mp4`,
    url: resolveRelativeUrl(url, contentUrl) ?? contentUrl,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "streamable",
    name: "Streamable",
    version: "0.1.0",
    kind: "hoster",
    preferYtdlp: true,
    urlPatterns: ["^https?://(?:www\\.)?streamable\\.com/[A-Za-z0-9_-]+(?:[/?#].*)?$"],
  },

  canHandle(url: string): boolean {
    const id = VIDEO_RE.exec(url)?.[1]?.toLowerCase();
    return id !== undefined && !RESERVED.has(id);
  },

  async checkOnline(ctx, url) {
    const info = await readVideo(ctx, url);
    if (!info) {
      return { state: "offline" };
    }
    return { state: "online", filename: info.title, sizeBytes: info.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    const info = await readVideo(ctx, url);
    if (!info) {
      throw new Error("streamable video not found");
    }
    return { url: info.url, filename: info.title };
  },
});
