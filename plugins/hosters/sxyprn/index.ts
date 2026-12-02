import { cookieHeader, utf8Bytes } from "../../lib/common.ts";
import { bytesToBase64 } from "../../lib/mega.ts";
import { cleanTitle } from "../../lib/sxyprn.ts";
import { fetchPage, safeName } from "../../lib/tube.ts";
import {
  type AccountCredentials,
  accountError,
  defineHosterPlugin,
  type HostContext,
} from "../../sdk/index.ts";

const URL_RE = /^https?:\/\/(?:www\.)?sxyprn\.(?:com|net)\/post\/([a-fA-F0-9]{13})(?:\.html)?/i;
const URL_PATTERN = URL_RE.source;
const BASE = "https://sxyprn.com";

const digitSum = (s = "") => [...s.replace(/\D/g, "")].reduce((a, c) => a + Number(c), 0);

/** Rebuilds the real media path from the obfuscated `data-vnfo` entry. */
export function mediaPath(vnfo: string, num: number): string {
  const tmp = vnfo.split("/");
  const a = digitSum(tmp[6]);
  const b = digitSum(tmp[7]);
  const token = bytesToBase64(utf8Bytes(`${a}-sxyprn.com-${b}`))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, ".");
  tmp[1] = `${tmp[1]}${num}/${token}`;
  tmp[5] = String(Number(tmp[5]) - (a + b));
  return tmp.join("/");
}

async function fetchPost(ctx: HostContext, url: string, account?: AccountCredentials) {
  const id = URL_RE.exec(url)?.[1] ?? "";
  const headers = account?.session ? { cookie: account.session } : undefined;
  const page = await fetchPage(ctx, `${BASE}/post/${id}.html`, "sxyprn", headers);
  if (!page || /class='page_message'[^>]*>\s*Post Not Found/i.test(page.text)) return null;
  const title = cleanTitle(/<meta property='og:title' content='(.*?)'\/>/.exec(page.text)?.[1]);
  return { id, text: page.text, filename: safeName(title, id, ".mp4") };
}

export default defineHosterPlugin({
  manifest: {
    id: "sxyprn",
    name: "SexyPorn",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
    preferYtdlp: true,
  },
  canHandle: (url) => URL_RE.test(url),
  async login(ctx, account) {
    const resp = await ctx.http.fetch(`${BASE}/php/login.php`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: `email=${encodeURIComponent(account.username)}&password=${encodeURIComponent(account.password)}`,
    });
    const session = cookieHeader(resp.headers) ?? "";
    const home = await ctx.http.fetch(`${BASE}/`, { headers: { cookie: session } });
    if (!/class=['"]lout_btn['"]/.test(home.text)) throw accountError("invalid", "login failed");
    return { valid: true, premium: false, session };
  },
  async checkOnline(ctx, url, account) {
    const p = await fetchPost(ctx, url, account);
    return p ? { state: "online", filename: p.filename } : { state: "offline" };
  },
  async resolveDownload(ctx, url, account) {
    const p = await fetchPost(ctx, url, account);
    if (!p) throw new Error("post not found");
    const json = /data-vnfo='([^']+)'/.exec(p.text)?.[1];
    if (!json || json.length <= 10) throw new Error("post has no video source");
    const map = JSON.parse(json) as Record<string, string>;
    const vnfo = map[p.id] ?? Object.values(map)[0];
    if (!vnfo) throw new Error("post has no video source");
    let num = 8;
    const js = /src\s*=\s*"(\/js\/main.*?)"/.exec(p.text)?.[1];
    if (js) {
      const resp = await ctx.http.fetch(`${BASE}${js}`);
      num = Number(/tmp\[1\]\s*\+\s*=\s*"(\d+)"\s*\+\s*"\/"/.exec(resp.text)?.[1] ?? num);
    }
    return { url: `${BASE}${mediaPath(vnfo, num)}`, filename: p.filename };
  },
});
