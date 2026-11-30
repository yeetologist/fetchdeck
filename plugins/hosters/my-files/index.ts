import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineHosterPlugin, isChallenge } from "../../sdk/index.ts";

// my-files.ru redirects to my-files.su; both spellings are still in the wild.
const URL_PATTERN = "^https?://(?:www\\.)?my-files\\.(?:ru|su)/([A-Za-z0-9]+)(?:[?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const OFFLINE_RE = /Файл был удалён|>File not found</i;
const FILE_PROPERTIES_RE = /FileProperties/;
const NAME_RE = /<h2\s+itemprop="name"[^>]*>\s*([^<]+?)\s*<\/h2>/i;
const SIZE_RE = /Размер файла\s*:\s*([\d.,]+\s*[A-Za-zА-Яа-я]+)/i;
const DIRECT_RE = /"(https?:\/\/[^/]+\/Save\/[^<>"']+)"/i;
const META_URL_RE = /itemprop="url"\s+href="(https?:\/\/[^"]+)"/i;
const UNIT_MAP: Readonly<Record<string, string>> = {
  байт: "B",
  кбайт: "KB",
  мбайт: "MB",
  гбайт: "GB",
};

function parseSize(raw: string | undefined): number | undefined {
  if (!raw) {
    return undefined;
  }
  const localised = raw.replace(
    /(байт|кбайт|мбайт|гбайт)/i,
    (unit) => UNIT_MAP[unit.toLowerCase()] ?? unit,
  );
  return parseHumanSize(localised.replace(",", "."));
}

interface PageMeta {
  readonly filename?: string;
  readonly sizeBytes?: number;
}

function parsePage(html: string): PageMeta {
  const rawName = NAME_RE.exec(html)?.[1];
  return {
    filename: rawName ? decodeHtmlEntities(rawName).trim() || undefined : undefined,
    sizeBytes: parseSize(SIZE_RE.exec(html)?.[1]),
  };
}

function checkOffline(html: string, status: number): boolean {
  return (
    status === 404 || status === 410 || OFFLINE_RE.test(html) || !FILE_PROPERTIES_RE.test(html)
  );
}

export default defineHosterPlugin({
  manifest: {
    id: "my-files",
    name: "My-Files",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (checkOffline(resp.text, resp.status)) {
      return { state: "offline" };
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`my-files returned HTTP ${resp.status}`);
    }
    const meta = parsePage(resp.text);
    if (!meta.filename) {
      return { state: "offline" };
    }
    return { state: "online", filename: meta.filename, sizeBytes: meta.sizeBytes };
  },

  async resolveDownload(ctx, url) {
    if (!URL_RE.test(url)) {
      throw new Error("invalid my-files url");
    }
    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (checkOffline(resp.text, resp.status)) {
      throw new Error("file not found on my-files");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`my-files returned HTTP ${resp.status}`);
    }
    const direct = DIRECT_RE.exec(resp.text)?.[1] ?? META_URL_RE.exec(resp.text)?.[1];
    if (!direct) {
      throw new Error("my-files download link not found");
    }
    return {
      url: decodeHtmlEntities(direct),
      filename: parsePage(resp.text).filename,
      headers: { Referer: resp.finalUrl || url },
    };
  },
});
