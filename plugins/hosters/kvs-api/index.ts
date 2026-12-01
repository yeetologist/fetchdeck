import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_RE =
  /^https?:\/\/(?:www\.)?(hclips\.com|videohclips\.com|privatehomeclips\.com|abxxx\.com|hotmovs\.(?:com|tube)|upornia\.(?:com|tube)|tubepornclassic\.com|thegay\.com|ooxxx\.com|mrgay\.com|bdsmx\.tube|(?:video)?hdzog\.com|hdzog\.tube|(?:video)?txxx\.com|txxx\.me|txxxporn\.tube|tubecup\.com|vjav\.com|vxxx\.com)\/(?:embed[/-](\d+)|videos?[/-](\d+)(?:\/[^/?#]*)?|videos\/[^/?#]*?-(\d+))\/?(?:[?#].*)?$/i;
const HEIGHTS: Record<string, number> = {
  "_sd.mp4": 480,
  ".mp4": 480,
  "_hd.mp4": 720,
  "_hq.mp4": 720,
  "_fhd.mp4": 1080,
};
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.,~";

function parse(url: string): { host: string; id: string } | null {
  const m = URL_RE.exec(url);
  const id = m?.[2] ?? m?.[3] ?? m?.[4];
  // video<site>.com and tubecup.com redirect to the main site.
  const host = m?.[1]
    .toLowerCase()
    .replace(/^video/, "")
    .replace("tubecup.com", "txxx.com");
  return host && id ? { host, id } : null;
}

// Rendition urls are base64 over a lookalike-Cyrillic alphabet ("." = "+", "," = "/", "~" = pad).
export function decodeVideoUrl(raw: string): string {
  const [first, hash, lip, lt] = raw.split("||");
  if (first.startsWith("http") || first.startsWith("/")) {
    let url = hash ? first.replace(/\/get_file\/\d+\/[0-9a-z]{32}\//, hash) : first;
    if (lip && lt) {
      url += `&lip=${lip}&lt=${lt}`;
    }
    return url;
  }
  const clean = first
    .replace(/А/g, "A")
    .replace(/В/g, "B")
    .replace(/С/g, "C")
    .replace(/Е/g, "E")
    .replace(/М/g, "M")
    .replace(/[^A-Za-z0-9.,~]/g, "");
  let out = "";
  for (let i = 0; i < clean.length; i += 4) {
    const [f, e, g, h] = [0, 1, 2, 3].map((k) => ALPHABET.indexOf(clean.charAt(i + k)));
    out += String.fromCharCode((f << 2) | (e >> 4));
    if (g !== 64 && g >= 0) {
      out += String.fromCharCode(((e & 15) << 4) | (g >> 2));
    }
    if (h !== 64 && h >= 0) {
      out += String.fromCharCode(((g & 3) << 6) | h);
    }
  }
  return decodeURIComponent(out);
}

function cropped(id: string, digits: number): string {
  return String(Number(id.length > digits ? `${id.slice(0, -digits)}${"0".repeat(digits)}` : "0"));
}

async function getJson(ctx: HostContext, url: string, referer: string): Promise<unknown> {
  const headers = { "X-Requested-With": "XMLHttpRequest", Referer: referer };
  let resp = await ctx.http.fetch(url, { headers });
  if (resp.status === 403) {
    resp = await ctx.http.fetch(url, { headers });
  }
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status === 404) {
    return null;
  }
  try {
    return JSON.parse(resp.text);
  } catch {
    throw new Error(`kvs-api returned HTTP ${resp.status}`);
  }
}

type Info =
  | { found: false }
  | { found: true; filename: string; host: string; id: string; page: string };

async function videoInfo(ctx: HostContext, url: string): Promise<Info> {
  const p = parse(url);
  if (!p) {
    return { found: false };
  }
  const page = `https://${p.host}/embed/${p.id}/`;
  const api = `https://${p.host}/api/json/video/86400/${cropped(p.id, 6)}/${cropped(p.id, 3)}/${p.id}.json`;
  const data = (await getJson(ctx, api, page)) as {
    video?: { title?: string; status_id?: string };
  } | null;
  const video = data?.video;
  if (video?.status_id !== "1") {
    return { found: false };
  }
  return {
    found: true,
    filename: `${(video.title ?? p.id).trim() || p.id}.mp4`,
    host: p.host,
    id: p.id,
    page,
  };
}

export default defineHosterPlugin({
  manifest: {
    id: "kvs-api",
    name: "KernelVideoSharing API",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_RE.source],
    preferYtdlp: true,
  },

  canHandle(url) {
    return parse(url) !== null;
  },

  async checkOnline(ctx, url) {
    const info = await videoInfo(ctx, url);
    return info.found ? { state: "online", filename: info.filename } : { state: "offline" };
  },

  async resolveDownload(ctx, url) {
    const info = await videoInfo(ctx, url);
    if (!info.found) {
      throw new Error("video not found on kvs-api");
    }
    const files = await getJson(
      ctx,
      `https://${info.host}/api/videofile.php?video_id=${info.id}&lifetime=8640000`,
      info.page,
    );
    if (!Array.isArray(files)) {
      const code = (files as { code?: string } | null)?.code ?? "no renditions";
      throw new Error(
        code === "private_video" ? "private video: account required" : `kvs-api: ${code}`,
      );
    }
    let best = "";
    let bestHeight = -1;
    for (const r of files as { format?: string; video_url?: string }[]) {
      const height = HEIGHTS[r.format ?? ""] ?? 1;
      if (r.video_url && height > bestHeight) {
        bestHeight = height;
        best = decodeVideoUrl(r.video_url);
      }
    }
    if (!best) {
      throw new Error("kvs-api: no renditions");
    }
    return {
      url: best.startsWith("/") ? `https://${info.host}${best}` : best,
      filename: info.filename,
      headers: { Referer: info.page },
    };
  },
});
