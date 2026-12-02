import type { HostContext } from "../sdk/index.ts";

export const IWARA_API = "https://apiq.iwara.tv";
export const IWARA_HOSTS = "iwara\\.tv|trollvids\\.com|iwara\\.ai";

/** Headers every API call needs; iwara.ai content is only served with its `x-site`. */
export function iwaraHeaders(url: string, token?: string): Record<string, string> {
  const h: Record<string, string> = { accept: "application/json" };
  if (/iwara\.ai/i.test(url)) h["x-site"] = "www.iwara.ai";
  if (token) h.authorization = `Bearer ${token}`;
  return h;
}

export interface IwaraItem {
  readonly id?: string;
  readonly title?: string;
  readonly message?: string;
  readonly private?: boolean;
  readonly embedUrl?: string | null;
  readonly fileUrl?: string;
  readonly user?: { readonly name?: string };
  readonly file?: { readonly size?: number };
  readonly files?: readonly { readonly id?: string; readonly name?: string }[];
}

/** `<uploader>_<id>_<title>`, falling back to `<id>_<title>` and `<id>`. */
export function iwaraBaseName(id: string, item: IwaraItem): string {
  const title = item.title?.trim();
  const user = item.user?.name;
  if (title && user) return `${user}_${id}_${title}`;
  return title ? `${id}_${title}` : id;
}

/** GETs an API path and returns the parsed object, or `null` on 404. */
export async function iwaraGet<T>(ctx: HostContext, url: string, headers: Record<string, string>) {
  const resp = await ctx.http.fetch(url, { headers });
  if (resp.status === 404) return null;
  if (!resp.text.trimStart().startsWith("{") && !resp.text.trimStart().startsWith("[")) {
    throw new Error(`iwara API returned HTTP ${resp.status}`);
  }
  return JSON.parse(resp.text) as T;
}
