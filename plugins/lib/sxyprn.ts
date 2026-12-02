import { decodeHtmlEntities } from "./common.ts";

export function cleanTitle(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return decodeHtmlEntities(raw)
    .replace(/(https?:\/\/.*?)(\s+|$)/g, "")
    .replace(/(#\w+)(?![\s\S]*#\w)[\s\S]*$/, "$1")
    .replace(/WATCH FULL VIDEO.+/s, "")
    .replace(/\s*on SexyPorn$/i, "")
    .trim();
}
