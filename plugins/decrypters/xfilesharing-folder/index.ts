import { createXfsDecrypter, XFS_SITES } from "../../lib/xfilesharing.ts";

export default createXfsDecrypter({
  id: "xfilesharing-folder",
  name: "XFileSharingPro Folder",
  version: "0.1.1",
  sites: XFS_SITES,
});
