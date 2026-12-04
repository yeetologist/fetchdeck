import type { HostContext, HttpRequestOptions, HttpResponse } from "../sdk/index.ts";
import { parseJsonObject } from "./common.ts";
import { sha256Hex } from "./sha256.ts";

export const GOFILE_API = "https://api.gofile.io";
const UA = "JDownloader<->Gofile";
const TOKEN_KEY = "gofile.guestToken";
const TOKEN_TTL_SECONDS = 1800;
const RETRY_SECONDS = 5;
const MAX_RETRIES = 5;

export interface GofileEntry {
  readonly id?: string;
  readonly type?: string;
  readonly code?: string;
  readonly name?: string;
  readonly size?: number;
  readonly link?: string;
  readonly directLink?: string;
  readonly passwordStatus?: string;
  readonly canAccess?: boolean;
  readonly children?: Readonly<Record<string, GofileEntry>>;
}

export interface GofileResponse {
  readonly status?: string;
  readonly data?: GofileEntry;
}

async function call(
  ctx: HostContext,
  url: string,
  options: HttpRequestOptions,
): Promise<HttpResponse> {
  for (let attempt = 0; ; attempt++) {
    const resp = await ctx.http.fetch(url, {
      ...options,
      headers: {
        ...options.headers,
        "User-Agent": UA,
        Origin: "https://gofile.io",
        Referer: "https://gofile.io/",
      },
    });
    const limited = resp.status === 429 || resp.text.includes('"error-rateLimit"');
    if (!limited) {
      if (resp.status < 200 || resp.status >= 300) {
        throw new Error(`gofile returned HTTP ${resp.status}`);
      }
      return resp;
    }
    if (attempt >= MAX_RETRIES) {
      throw new Error("gofile rate limit reached, try again later");
    }
    await ctx.wait(RETRY_SECONDS);
  }
}

export async function gofileToken(ctx: HostContext): Promise<string> {
  const cached = ctx.cache.get(TOKEN_KEY);
  if (cached) {
    return cached;
  }
  const resp = await call(ctx, `${GOFILE_API}/accounts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{}",
  });
  const data = parseJsonObject<{ status?: string; data?: { token?: string } }>(resp.text, "gofile");
  const token = data.data?.token;
  if (data.status?.toLowerCase() !== "ok" || !token) {
    throw new Error("gofile could not create a guest token");
  }
  ctx.cache.set(TOKEN_KEY, token, TOKEN_TTL_SECONDS);
  return token;
}

export async function gofileContents(
  ctx: HostContext,
  id: string,
  token: string,
): Promise<GofileResponse> {
  const block = Math.floor(Date.now() / 1000 / 14400);
  const resp = await call(ctx, `${GOFILE_API}/contents/${id}?contentId=${id}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-Website-Token": sha256Hex(`${UA}::${""}::${token}::${block}::9844d94d963d30`),
    },
  });
  return parseJsonObject<GofileResponse>(resp.text, "gofile");
}
