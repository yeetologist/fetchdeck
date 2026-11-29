# Domain Glossary

Canonical mapping from `svn_trunk` Java domain terms to FetchDeck Rust types and modules so every unit uses consistent names (with zero JDownloader branding).

| `svn_trunk` Term | Source Reference | Meaning | Rust Name | Target Module |
| --- | --- | --- | --- | --- |
| `DownloadLink` | `src/jd/plugins/DownloadLink.java` | Single downloadable file item, URL, metadata, state | `DownloadItem` | `fetchdeck_core::download::DownloadItem` |
| `FilePackage` | `src/jd/plugins/FilePackage.java` | Logical group of download items sharing folder/status | `DownloadPackage` | `fetchdeck_core::download::DownloadPackage` |
| `CrawledLink` | `src/jd/controlling/linkcrawler/CrawledLink.java` | Unconfirmed link staged in LinkGrabber | `GrabbedLink` | `fetchdeck_core::linkgrabber::GrabbedLink` |
| `CrawledPackage` | `src/jd/controlling/linkcrawler/CrawledPackage.java` | Staged package grouping grabbed links before download | `GrabbedPackage` | `fetchdeck_core::linkgrabber::GrabbedPackage` |
| `LinkCollector` / `LinkCrawler` | `src/jd/controlling/linkcollector/`, `linkcrawler/` | Ingestion pipeline: extract, decrypt, group staged links | `LinkGrabber` / `LinkResolver` | `fetchdeck_core::linkgrabber` |
| `LinkChecker` | `src/jd/controlling/linkchecker/LinkChecker.java` | Concurrent online availability & size prober | `AvailabilityChecker` | `fetchdeck_core::linkgrabber::checker` |
| `LinknameCleaner` / `ParsedFilename` | `src/jd/controlling/linkcollector/LinknameCleaner.java`, `src/jd/plugins/ParsedFilename.java` | Filename sanitization, multipart archive extension parsing, package name normalization | `FilenameNormalizer` / `ParsedFilename` | `fetchdeck_core::linkgrabber::naming` |
| `PackagizerController` / `PackagizerRule` | `src/org/jdownloader/controlling/packagizer/` | Rule engine assigning package name, folder, filename via `<jd:*>` variables | `PackageRuleEngine` / `PackageRule` | `fetchdeck_core::linkgrabber::rules` |
| `LinkFilterController` / `FilterRule` | `src/org/jdownloader/controlling/filter/` | Predicate engine filtering grabbed links by size, type, regex | `LinkFilterEngine` / `FilterRule` | `fetchdeck_core::linkgrabber::filter` |
| `FileBytesMap` / `FileBytesMapEntry` | `src/jd/plugins/download/raf/FileBytesMap.java` | Sorted non-overlapping byte-interval tracker for multi-chunk resume | `ByteRangeMap` / `ByteSpan` | `fetchdeck_core::engine::byte_map` |
| `ChunkRange` / `MaxJumpStrategy` | `src/jd/plugins/download/raf/ChunkRange.java`, `MaxJumpStrategy.java` | HTTP byte range (`from..=to`) and adaptive chunk-splitting scheduler | `ChunkRange` / `ChunkScheduler` | `fetchdeck_core::engine::chunk` |
| `HTTPDownloader` / `HTTPChunk` / `RAFDownload` | `src/jd/plugins/download/raf/` | Multi-chunk HTTP/S file download task and per-chunk worker | `HttpDownloadTask` / `ChunkWorker` | `fetchdeck_core::engine::http` |
| `DownloadSpeedManager` / `ManagedThrottledConnectionHandler` | `src/jd/controlling/downloadcontroller/DownloadSpeedManager.java` | Global and per-connection bandwidth throttling & speed meter | `BandwidthLimiter` | `fetchdeck_core::engine::throttle` |
| `DownloadWatchDog` / `DownloadController` | `src/jd/controlling/downloadcontroller/` | Download queue persistence, concurrency scheduler, retry orchestration | `QueueScheduler` / `DownloadQueue` | `fetchdeck_core::queue` |
| `HashInfo` / `HashResult` | `src/jd/plugins/download/HashInfo.java`, `HashResult.java` | Checksum spec (SHA-512/256/1, MD5, Whirlpool, CRC32/C) and verification result | `ChecksumSpec` / `ChecksumResult` | `fetchdeck_core::checksum` |
| `PluginsC` (`D`, `C`, `R`) | `src/org/jdownloader/container/` | Encrypted link container decoders (DLC, CCF, RSDF) | `ContainerDecoder` (`DlcDecoder`, `CcfDecoder`, `RsdfDecoder`) | `fetchdeck_core::container` |
| `PluginForHost` / `PluginForDecrypt` | `src/jd/plugins/` | Hoster & decrypter plugin contracts (JS-backed via QuickJS) | `HosterPlugin` / `DecrypterPlugin` (TS SDK, `plugins/sdk`) | `fetchdeck_plugin_rt::QuickJsHost` |
| `Archive` / `ArchiveType` / `SplitType` / `ContentView` | `src/org/jdownloader/extensions/extraction/` | Multi-part archive grouping, format/part detection, archive content manifest | `ArchiveSet` / `ArchiveKind` / `SplitKind` / `ArchiveManifest` | `fetchdeck_core::extract` |
| `SubConfiguration` / `JsonConfig` / `Storable` | `src/jd/config/`, `org.appwork.storage` | Persisted application settings and queue snapshots | `AppConfig` + `turso` SQLite tables | `fetchdeck_core::storage` |
| `ClipboardMonitoring` | `src/jd/controlling/ClipboardMonitoring.java` | OS clipboard watcher feeding URLs into LinkGrabber | `ClipboardWatcher` | `fetchdeck_core::linkgrabber::clipboard` |
