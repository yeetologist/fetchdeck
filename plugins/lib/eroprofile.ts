import { decodeHtmlEntities } from "./common.ts";

export const ACCOUNT_RE =
  />\s*You do not have the required privileges to view this page|>\s*No access\s*<|>\s*Access denied/;

export function eroTitle(text: string): string | undefined {
  const raw =
    /<tr><th>\s*Title:\s*<\/th><td>([^<>"]*?)<\/td><\/tr>/.exec(text)?.[1] ??
    /<title>(?:EroProfile\s*-\s*)?([^<>"]*?)(?:\s*-\s*EroProfile\s*)?<\/title>/.exec(text)?.[1];
  return raw ? decodeHtmlEntities(raw.trim()) : undefined;
}

export function eroHeaders(session?: string): Record<string, string> {
  return {
    cookie: session ? `lang=en; ${session}` : "lang=en",
    "accept-language": "en-us,en;q=0.5",
  };
}
