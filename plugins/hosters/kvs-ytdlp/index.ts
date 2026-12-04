import { createKvsHoster, KVS_YTDLP_SITES } from "../../lib/kvs.ts";

export default createKvsHoster({
  id: "kvs-ytdlp",
  name: "KernelVideoSharing (yt-dlp first)",
  version: "0.1.1",
  sites: KVS_YTDLP_SITES,
  preferYtdlp: true,
  followEmbed: true,
});
