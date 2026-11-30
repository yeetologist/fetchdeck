import { createYetiShareHoster } from "../../lib/yetishare.ts";

export default createYetiShareHoster({
  id: "cyberfile",
  name: "CyberFile",
  version: "0.1.0",
  sites: [{ host: "cyberfile.me", aliases: ["cyberfile.su"], name: "CyberFile" }],
  urlPatterns: [
    "^https?://(?:www\\.)?cyberfile\\.(?:me|su)/([A-Za-z0-9]+)(?:/([^/?#]+))?(?:[?#].*)?$",
  ],
});
