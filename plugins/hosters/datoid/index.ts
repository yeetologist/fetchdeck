import { decodeHtmlEntities, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN = "^https?://(?:www\\.)?datoid\\.(?:cz|sk|com)/([A-Za-z0-9]{2,})(?:/([^/?#]+))?";
const URL_RE = new RegExp(URL_PATTERN, "i");
const XHR = {
  "X-Requested-With": "XMLHttpRequest",
  Accept: "application/json, text/javascript, */*; q=0.01",
};

interface FileDetails {
  error?: string;
  files?: { filename?: string; filesize_bytes?: number }[];
}

interface DownloadJson {
  download_link?: string;
  error?: string;
}

function parts(url: string): { code: string; name?: string } {
  const m = URL_RE.exec(url);
  if (!m) {
    throw new Error("invalid datoid url");
  }
  return { code: m[1], name: m[2] };
}

async function getText(
  ctx: HostContext,
  url: string,
  headers?: Record<string, string>,
): Promise<string> {
  const resp = await ctx.http.fetch(url, { headers });
  if (isChallenge(resp)) {
    throw blockedError();
  }
  if (resp.status < 200 || resp.status >= 300) {
    throw new Error(`datoid returned HTTP ${resp.status}`);
  }
  return resp.text;
}

function downloadLink(json: DownloadJson): string | undefined {
  if (json.error === "IP in use") {
    throw new Error("datoid: another download from this IP is running, retry later");
  }
  return json.download_link || undefined;
}

export default defineHosterPlugin({
  manifest: {
    id: "datoid",
    name: "Datoid",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const { code, name } = parts(url);
    const target = `http://datoid.cz/${code}${name ? `/${name}` : ""}`;
    const json = parseJsonObject<FileDetails>(
      await getText(
        ctx,
        `https://api.datoid.cz/v1/get-file-details?url=${encodeURIComponent(target)}`,
      ),
      "datoid api",
    );
    if (json.error) {
      if (/^File (?:not found|was blocked|was deleted)$/i.test(json.error)) {
        return { state: "offline" };
      }
      throw new Error(`datoid: ${json.error}`);
    }
    const file = json.files?.[0];
    return {
      state: "online",
      filename: file?.filename,
      sizeBytes: file?.filesize_bytes,
    };
  },

  // shortcut: free download only; no account/credits path yet.
  async resolveDownload(ctx, url) {
    const { code } = parts(url);
    const page = `https://datoid.cz/${code}`;
    const resp = await ctx.http.fetch(page);
    if (isChallenge(resp)) {
      throw blockedError();
    }
    if (resp.status === 404 || !resp.finalUrl.includes(code)) {
      throw new Error("file not found on datoid");
    }
    const html = resp.text;
    if (html.includes('class="bPopup free-popup file-on-page big-file"')) {
      throw new Error("datoid: file too big for free download, account required");
    }
    if (/>\s*Soubor byl zablokován\./.test(html)) {
      throw new Error("datoid: file is blocked");
    }
    const cont =
      /class="[^"]*?btn btn-large btn-download detail-download" href="(\/f\/[^<>"]+)"/.exec(
        html,
      )?.[1];
    if (!cont) {
      throw new Error("datoid download button not found");
    }
    const first = parseJsonObject<DownloadJson>(
      await getText(ctx, `https://datoid.cz${decodeHtmlEntities(cont)}?request=1`, XHR),
      "datoid download",
    );
    let link = downloadLink(first);
    if (!link) {
      const popup = await getText(ctx, `https://datoid.cz/detail/popup-download?code=${code}`, XHR);
      if (
        popup.includes('"No anonymous free slots"') ||
        popup.includes('class="hidden free-slots-in-use"')
      ) {
        throw new Error("datoid: no free slots available, retry later");
      }
      if (popup.includes('class="hidden big-file"')) {
        throw new Error("datoid: file too big for free download, account required");
      }
      link = downloadLink(parseJsonObject<DownloadJson>(popup, "datoid popup"));
    }
    if (!link) {
      throw new Error("datoid download link not found");
    }
    return { url: link, headers: { Referer: page } };
  },
});
