import { headerValue, parseJsonObject } from "../../lib/common.ts";
import {
  blockedError,
  defineHosterPlugin,
  type HostContext,
  isChallenge,
} from "../../sdk/index.ts";

const URL_PATTERN =
  "^https?://(?:[a-z0-9-]+\\.)*box\\.(?:com|net)/s(?:hared)?/([a-z0-9]{32}|[a-z0-9]{20})/file/(\\d+)(?:[/?#].*)?$";
const URL_RE = new RegExp(URL_PATTERN, "i");

interface TokenEntry {
  readonly read?: string;
}

interface BoxFileInfo {
  readonly name?: string;
  readonly size?: number;
  readonly download_url?: string;
  readonly permissions?: {
    readonly can_download?: boolean;
  };
  readonly file_version?: {
    readonly id?: string;
  };
  readonly representations?: {
    readonly entries?: ReadonlyArray<{
      readonly representation?: string;
      readonly content?: {
        readonly url_template?: string;
      };
    }>;
  };
}

function isOfflineResponse(status: number, finalUrl: string, text: string): boolean {
  if (status === 404 || status === 410) {
    return true;
  }
  if (/^https?:\/\/[^/]+\/freeshare(?:[?#]|$)/i.test(finalUrl)) {
    return true;
  }
  return (
    /<title>Box \| 404 Page Not Found<\/title>/i.test(text) || /error_message_not_found/i.test(text)
  );
}

function isPasswordProtected(text: string): boolean {
  return (
    /passwordRequired/i.test(text) ||
    (/incorrectPassword/i.test(text) && /"status"\s*:\s*403/.test(text))
  );
}

function extractRequestToken(text: string): string | undefined {
  return (
    /Box\.config\.requestToken\s*=\s*'([^']+)'/.exec(text)?.[1] ??
    /"requestToken"\s*:\s*"([^"]+)"/.exec(text)?.[1]
  );
}

function applyExtension(name: string, ext: string): string {
  const clean = name.trim();
  if (clean.toLowerCase().endsWith(ext.toLowerCase())) {
    return clean;
  }
  return clean.replace(/\.[^.]+$/, "") + ext;
}

type ProbeResult =
  | { readonly offline: true }
  | {
      readonly offline: false;
      readonly sharedName: string;
      readonly fileId: string;
      readonly tokenRead: string;
      readonly info: BoxFileInfo;
    };

async function probeFile(ctx: HostContext, url: string): Promise<ProbeResult> {
  const match = URL_RE.exec(url);
  if (!match) {
    return { offline: true };
  }
  const sharedName = match[1];
  const fileId = match[2];
  const contentUrl = url.replace(/box\.net\//i, "box.com/").replace(/[?#].*$/, "");
  const rootFolder = contentUrl.replace(/\/file\/\d+$/i, "");
  const originMatch = /^(https?:\/\/[^/]+)/i.exec(contentUrl);
  const origin = originMatch ? originMatch[1] : "https://app.box.com";

  const rootResp = await ctx.http.fetch(rootFolder, {
    headers: { "Accept-Language": "en-gb, en;q=0.8" },
  });
  if (isChallenge(rootResp)) {
    throw blockedError();
  }
  if (isOfflineResponse(rootResp.status, rootResp.finalUrl, rootResp.text)) {
    return { offline: true };
  }
  if (isPasswordProtected(rootResp.text)) {
    throw new Error("box.com share is password-protected");
  }
  const requestToken = extractRequestToken(rootResp.text);
  if (!requestToken) {
    throw new Error("box.com requestToken not found");
  }

  const fileResp = await ctx.http.fetch(contentUrl, {
    headers: { "Accept-Language": "en-gb, en;q=0.8" },
  });
  if (isChallenge(fileResp)) {
    throw blockedError();
  }
  if (isOfflineResponse(fileResp.status, fileResp.finalUrl, fileResp.text)) {
    return { offline: true };
  }

  const tokenResp = await ctx.http.fetch(`${origin}/app-api/enduserapp/elements/tokens`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Request-Token": requestToken,
      "X-Request-Token": requestToken,
      "X-Box-EndUser-API": `sharedName=${sharedName}`,
      "X-Box-Client-Name": "box_preview_client",
      "X-Box-Client-Version": "development",
      Origin: origin,
    },
    body: JSON.stringify({ fileIDs: [`file_${fileId}`] }),
  });
  if (isChallenge(tokenResp)) {
    throw blockedError();
  }
  if (tokenResp.status < 200 || tokenResp.status >= 300) {
    throw new Error(`box.com token endpoint returned HTTP ${tokenResp.status}`);
  }
  const tokenMap = parseJsonObject<Record<string, TokenEntry>>(tokenResp.text, "box.com tokens");
  const tokenRead = tokenMap[`file_${fileId}`]?.read;
  if (!tokenRead) {
    throw new Error("box.com read token missing");
  }

  const fields =
    "permissions,shared_link,sha1,file_version,name,size,extension,representations,watermark_info,authenticated_download_url,is_download_available";
  const infoResp = await ctx.http.fetch(
    `https://api.box.com/2.0/files/${fileId}?fields=${fields}`,
    {
      headers: {
        Authorization: `Bearer ${tokenRead}`,
        BoxApi: `shared_link=https://app.box.com/s/${sharedName}`,
        "X-Box-Client-Name": "ContentPreview",
        Origin: "https://app.box.com",
      },
    },
  );
  if (isChallenge(infoResp)) {
    throw blockedError();
  }
  if (infoResp.status === 404 || infoResp.status === 410) {
    return { offline: true };
  }
  if (infoResp.status < 200 || infoResp.status >= 300) {
    throw new Error(`box.com file API returned HTTP ${infoResp.status}`);
  }
  const info = parseJsonObject<BoxFileInfo>(infoResp.text, "box.com file info");
  return { offline: false, sharedName, fileId, tokenRead, info };
}

export default defineHosterPlugin({
  manifest: {
    id: "box",
    name: "Box.com",
    version: "0.1.0",
    kind: "hoster",
    urlPatterns: [URL_PATTERN],
  },

  canHandle(url: string): boolean {
    return URL_RE.test(url);
  },

  async checkOnline(ctx, url) {
    const probed = await probeFile(ctx, url);
    if (probed.offline) {
      return { state: "offline" };
    }
    return {
      state: "online",
      filename: probed.info.name,
      sizeBytes: typeof probed.info.size === "number" ? probed.info.size : undefined,
    };
  },

  async resolveDownload(ctx, url) {
    const probed = await probeFile(ctx, url);
    if (probed.offline) {
      throw new Error("box.com file not found");
    }
    const { sharedName, fileId, tokenRead, info } = probed;
    const baseName = info.name;

    if (info.permissions?.can_download) {
      const dlResp = await ctx.http.fetch(
        `https://api.box.com/2.0/files/${fileId}?fields=download_url`,
        {
          headers: {
            Authorization: `Bearer ${tokenRead}`,
            BoxApi: `shared_link=https://app.box.com/s/${sharedName}`,
            "X-Box-Client-Name": "box-content-preview",
            "X-Box-Client-Version": "1.54.0",
            Origin: "https://app.box.com",
          },
        },
      );
      if (isChallenge(dlResp)) {
        throw blockedError();
      }
      if (dlResp.status === 403) {
        throw new Error("box.com download requires account permission");
      }
      if (dlResp.status < 200 || dlResp.status >= 300) {
        throw new Error(`box.com download_url API returned HTTP ${dlResp.status}`);
      }
      const dlInfo = parseJsonObject<BoxFileInfo>(dlResp.text, "box.com download_url");
      if (!dlInfo.download_url) {
        throw new Error("box.com download_url missing");
      }
      return {
        url: dlInfo.download_url,
        filename: baseName,
      };
    }

    const versionId = info.file_version?.id;
    const entries = info.representations?.entries ?? [];
    const query = `access_token=${encodeURIComponent(tokenRead)}&shared_link=${encodeURIComponent(`https://app.box.com/s/${sharedName}`)}`;

    for (const entry of entries) {
      const rep = entry.representation?.toLowerCase();
      const tpl = entry.content?.url_template;
      if (rep === "dash") {
        const streamUrl = tpl?.includes("/dash/")
          ? `${tpl.replace("/dash/", "/mp4/")}?${query}`
          : versionId
            ? `https://public.boxcloud.com/api/2.0/internal_files/${fileId}/versions/${versionId}/representations/mp4/content/?${query}`
            : undefined;
        if (streamUrl) {
          return {
            url: streamUrl,
            filename: baseName ? applyExtension(baseName, ".mp4") : `${fileId}.mp4`,
          };
        }
      } else if (rep === "pdf") {
        const pdfUrl = tpl?.includes("/pdf/")
          ? `${tpl}?${query}`
          : versionId
            ? `https://public.boxcloud.com/api/2.0/internal_files/${fileId}/versions/${versionId}/representations/pdf/content/?${query}`
            : undefined;
        if (pdfUrl) {
          return {
            url: pdfUrl,
            filename: baseName ? applyExtension(baseName, ".pdf") : `${fileId}.pdf`,
          };
        }
      }
    }

    const detail = headerValue(
      { info: info.permissions?.can_download === false ? "download disabled" : "" },
      "info",
    );
    throw new Error(
      detail ? `box.com file is not downloadable (${detail})` : "box.com file is not downloadable",
    );
  },
});
