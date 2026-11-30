import { decodeHtmlEntities, parseHumanSize } from "../../lib/common.ts";
import { blockedError, defineDecrypterPlugin, isChallenge } from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:[a-z0-9]+\\.)?file2\\.me/d/([a-z0-9]+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");
const ORIGIN_RE = /^https?:\/\/[^/]+/i;

const OFFLINE_RE = />\s*업로드 파일이 없습니다/i;

interface Row {
  readonly filename: string;
  readonly sizeBytes?: number;
  readonly fileId: string;
}

function parseRows(html: string): Row[] {
  const table = /<tbody>(.*?)<\/table>/is.exec(html)?.[1];
  if (!table) {
    return [];
  }
  const rows: Row[] = [];
  for (const row of table.split(/<\/td>\s*<\/tr>/i)) {
    const cells = [...row.matchAll(/<td class="visible-md[^"]*"[^>]*>([^<]+)<\/td>/gi)].map(
      (cell) => cell[1],
    );
    if (cells.length === 0) {
      continue;
    }
    const fileId = /\/Act\/fileDown\/([a-f0-9]{32})/i.exec(row)?.[1];
    if (!fileId) {
      continue;
    }
    const filename = cells[1] ? decodeHtmlEntities(cells[1]).trim() : undefined;
    if (!filename) {
      continue;
    }
    rows.push({
      filename,
      sizeBytes: parseHumanSize(cells[2]),
      fileId,
    });
  }
  return rows;
}

export default defineDecrypterPlugin({
  manifest: {
    id: "file2me",
    name: "File2Me",
    version: "0.1.0",
    kind: "decrypter",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async decryptLinks(ctx, url) {
    const contentId = URL_RE.exec(url)?.[1];
    const origin = ORIGIN_RE.exec(url)?.[0];
    if (!contentId || !origin) {
      throw new Error("invalid file2.me url");
    }

    const resp = await ctx.http.fetch(url);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || OFFLINE_RE.test(resp.text)) {
      throw new Error("file not found on file2.me");
    }
    if (resp.status < 200 || resp.status >= 300) {
      throw new Error(`file2.me returned HTTP ${resp.status}`);
    }
    if (/name="check_pass"/i.test(resp.text)) {
      throw new Error("file2.me links with passwords are not supported");
    }

    const rows = parseRows(resp.text);
    if (rows.length === 0) {
      throw new Error("file2.me share has no files");
    }
    const title = /<h5 class="title">\s*([^<]+)\s*<\/h5>/i.exec(resp.text)?.[1];
    return {
      packageName: title ? decodeHtmlEntities(title).trim() : contentId,
      links: rows.map((row) => ({
        url: `${origin}/Act/fileDown/${row.fileId}`,
        filename: row.filename,
        sizeBytes: row.sizeBytes,
      })),
    };
  },
});
