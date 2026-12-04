# URL domain drift vs upstream (2026-12-04)

Method: for each plugin sample URL (replay fixtures and `crates/plugin-rt/tests/*.rs`), the host was swapped for every domain the census lists for the matching upstream plugin (`plugins/census/*.json`: `domain` + `aliases`), and the plugin's `urlPatterns` + `canHandle` were asked to claim it. Only plugins with a sample URL on one of the census domains are covered, so this list is a lower bound.

Some rows are path-shape differences rather than missing mirrors (for example `docs.google.com` or `i.ibb.co` use different URL paths than the sample); check each before adding a domain.

| Plugin | Upstream | Missing | Domains not claimed |
| --- | --- | --- | --- |
| `hosters/kvs-ytdlp` | `CamwhoreshdCom.java` | 1/2 | `cwtvembeds.com` |
| `hosters/imgbb` | `ImgbbCo.java` | 1/3 | `i.ibb.co` |
| `decrypters/multiup` | `MultiupOrgCrawler.java` | 1/4 | `multiup.org` |
| `hosters/wesendit` | `WesenditComCrawler.java` | 1/2 | `w-si.link` |
| `hosters/arte` | `ArteMediathekV3.java` | 1/2 | `arte.fr` |
| `decrypters/arte-collection` | `ArteMediathekV3.java` | 1/2 | `arte.fr` |
| `decrypters/dramacool9` | `DramaCoolVideo.java` | 12/13 | `asianc.sh`, `dramacool.pa`, `dramacool.cr`, `dramacool.ch`, `dramacool.bz`, `dramacool.video`, `dramacool.movie`, `dramacool.so`, `dramacool.link`, `dramacool.vc`, `dramacool.fo`, `asianctv.net` |
| `hosters/yandex-album` | `DiskYandexNetFolder.java` | 8/9 | `disk.yandex.net`, `yandex.net`, `yandex.com`, `yandex.com.tr`, `yandex.ru`, `yandex.ua`, `yadisk.cc`, `yandex.kz` |
| `hosters/yandex-disk` | `DiskYandexNetFolder.java` | 5/9 | `yandex.com.tr`, `yandex.ua`, `yadi.sk`, `yadisk.cc`, `yandex.kz` |
| `hosters/google-drive` | `GoogleDrive.java` | 2/3 | `docs.google.com`, `drive.usercontent.google.com` |
| `hosters/xvideos` | `XvideosComProfile.java` | 1/11 | `xvideos.red` |
| `decrypters/xvideos-profile` | `XvideosComProfile.java` | 1/11 | `xvideos.red` |
| `hosters/doodstream` | `DoodstreamCom.java` | 1/37 | `d-s.io` |
