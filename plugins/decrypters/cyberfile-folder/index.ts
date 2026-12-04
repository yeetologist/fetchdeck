import { createYetiShareDecrypter } from "../../lib/yetishare.ts";

export default createYetiShareDecrypter({
  id: "cyberfile-folder",
  name: "CyberFile Folder",
  version: "0.1.1",
  sites: [{ host: "cyberfile.me", aliases: ["cyberfile.su"], name: "CyberFile" }],
  urlPatterns: [
    "^https?://(?:www\\.)?cyberfile\\.(?:me|su)/(shared|folder)/([A-Za-z0-9_-]+)(?:/([^/?#]+))?(?:[/?#].*)?$",
  ],
});
