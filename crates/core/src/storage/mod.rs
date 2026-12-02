mod accounts;

use std::path::Path;

use serde::{Deserialize, Serialize};
use thiserror::Error;
use turso::{Builder, Connection, Database, Row, Value, params_from_iter};

use crate::checksum::ChecksumSpec;
use crate::engine::byte_map::ByteRangeSnapshot;
use crate::hosterrules::HosterRule;
use crate::linkgrabber::GrabbedLink;
use crate::proxy::ProxyRule;
use crate::scheduler::ScheduleEntry;
pub use accounts::{AccountStatus, AccountView};

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("database error: {0}")]
    Database(#[from] turso::Error),
    #[error("serialization error: {0}")]
    Json(#[from] serde_json::Error),
    #[error("filesystem error: {0}")]
    Io(#[from] std::io::Error),
    #[error("invalid persisted data: {0}")]
    InvalidData(String),
    #[error("credential encryption error: {0}")]
    Crypto(&'static str),
}

/// Lifecycle state of a queued download item.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum DownloadStatus {
    Queued,
    Running,
    Paused,
    Completed,
    Extracting,
    Failed,
    Skipped,
}

impl DownloadStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Queued => "queued",
            Self::Running => "running",
            Self::Paused => "paused",
            Self::Completed => "completed",
            Self::Extracting => "extracting",
            Self::Failed => "failed",
            Self::Skipped => "skipped",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, StorageError> {
        match raw {
            "queued" => Ok(Self::Queued),
            "running" => Ok(Self::Running),
            "paused" => Ok(Self::Paused),
            "completed" => Ok(Self::Completed),
            "extracting" => Ok(Self::Extracting),
            "failed" => Ok(Self::Failed),
            "skipped" => Ok(Self::Skipped),
            other => Err(StorageError::InvalidData(format!(
                "unknown download status: {other}"
            ))),
        }
    }
}

/// Filename collision handling policy (ADR-014).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CollisionPolicy {
    #[default]
    AutoRename,
    Skip,
    Overwrite,
}

/// Post-download archive extraction defaults (ADR-015).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ExtractionConfig {
    pub auto_extract_enabled: bool,
    pub smart_subfolder: bool,
    pub delete_archives_after_extract: bool,
    /// Global password list tried after any container-supplied passwords.
    #[serde(default)]
    pub passwords: Vec<String>,
}

impl Default for ExtractionConfig {
    fn default() -> Self {
        Self {
            auto_extract_enabled: true,
            smart_subfolder: true,
            delete_archives_after_extract: false,
            passwords: Vec::new(),
        }
    }
}

const fn default_captcha_timeout() -> u64 {
    300
}

const fn default_true() -> bool {
    true
}

const fn default_various_package_limit() -> usize {
    1
}

fn default_hidden_columns() -> Vec<String> {
    vec!["Priority".to_owned()]
}

/// Persisted application configuration (ADR-007, ADR-014, ADR-015, ADR-019, ADR-022).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[allow(clippy::struct_excessive_bools)]
pub struct AppConfig {
    pub default_download_dir: String,
    pub max_concurrent_downloads: usize,
    pub max_chunks_per_download: usize,
    pub speed_limit_bytes_per_sec: Option<u64>,
    pub collision_policy: CollisionPolicy,
    pub clipboard_monitor_enabled: bool,
    pub extraction: ExtractionConfig,
    pub dlc_key_service_url: Option<String>,
    #[serde(default)]
    pub api_bind: Option<std::net::SocketAddr>,
    #[serde(default = "default_captcha_timeout")]
    pub captcha_timeout_secs: u64,
    /// Silent signed plugin-channel updates (ADR-029).
    #[serde(default = "default_true")]
    pub plugin_auto_update: bool,
    /// Append `<fd:packagename>` to the default download folder for new staged packages.
    #[serde(default)]
    pub subfolder_by_package: bool,
    /// Automatically deep-analyze unrecognized HTML pages when adding links.
    #[serde(default = "default_true")]
    pub deep_analyze_unknown_html: bool,
    /// Group small filename-derived packages (`<= various_package_limit` links) into `"Various Files"`.
    #[serde(default = "default_true")]
    pub various_package_enabled: bool,
    /// Maximum links in a filename-derived package before it leaves `"Various Files"` (`0` disables).
    #[serde(default = "default_various_package_limit")]
    pub various_package_limit: usize,
    /// Group unmatched offline links into `"Offline Files"`.
    #[serde(default = "default_true")]
    pub offline_package_enabled: bool,
    /// Column names hidden in the Downloads table.
    #[serde(default = "default_hidden_columns")]
    pub hidden_download_columns: Vec<String>,
    /// Column names hidden in the `LinkGrabber` table.
    #[serde(default = "default_hidden_columns")]
    pub hidden_grabber_columns: Vec<String>,
    /// Click'n'Load listener on `127.0.0.1:9666` (ADR-032).
    #[serde(default = "default_true")]
    pub clicknload_enabled: bool,
    /// Watch a folder for link lists and containers (ADR-032).
    #[serde(default)]
    pub folder_watch_enabled: bool,
    /// Folder to watch; `None` uses `<data dir>/folderwatch`.
    #[serde(default)]
    pub folder_watch_dir: Option<String>,
    /// Per-domain chunk and parallel-download limits (ADR-032).
    #[serde(default)]
    pub hoster_rules: Vec<HosterRule>,
    /// Timed start, pause and speed-limit actions (ADR-032).
    #[serde(default)]
    pub schedule: Vec<ScheduleEntry>,
    /// Hold off idle sleep while anything downloads (ADR-032).
    #[serde(default = "default_true")]
    pub keep_awake_while_downloading: bool,
    /// HTTP / SOCKS5 proxies, optionally per domain (ADR-032).
    // shortcut: proxy credentials are stored in the config in plain text, upgrade to sealed storage like account passwords if users store passwords here
    #[serde(default)]
    pub proxies: Vec<ProxyRule>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            default_download_dir: "downloads".to_owned(),
            max_concurrent_downloads: 3,
            max_chunks_per_download: 4,
            speed_limit_bytes_per_sec: None,
            collision_policy: CollisionPolicy::AutoRename,
            clipboard_monitor_enabled: true,
            extraction: ExtractionConfig::default(),
            dlc_key_service_url: None,
            api_bind: None,
            captcha_timeout_secs: default_captcha_timeout(),
            plugin_auto_update: true,
            subfolder_by_package: false,
            deep_analyze_unknown_html: true,
            various_package_enabled: true,
            various_package_limit: default_various_package_limit(),
            offline_package_enabled: true,
            hidden_download_columns: default_hidden_columns(),
            hidden_grabber_columns: default_hidden_columns(),
            clicknload_enabled: true,
            folder_watch_enabled: false,
            folder_watch_dir: None,
            hoster_rules: Vec::new(),
            schedule: Vec::new(),
            keep_awake_while_downloading: true,
            proxies: Vec::new(),
        }
    }
}

/// Persisted download package row (`DownloadPackage`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DownloadPackageRecord {
    pub id: String,
    pub name: String,
    pub download_folder: String,
    pub comment: Option<String>,
    pub created_at: i64,
    pub sort_order: i64,
    /// Archive passwords supplied by the source container (tried first on extraction).
    #[serde(default)]
    pub passwords: Vec<String>,
}

/// Persisted download item row (`DownloadItem`) including `ByteRangeSnapshot` resume state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DownloadItemRecord {
    pub id: String,
    pub package_id: String,
    pub url: String,
    pub host: String,
    pub filename: String,
    pub final_size: Option<u64>,
    pub status: DownloadStatus,
    pub priority: i8,
    pub enabled: bool,
    pub auto_extract: Option<bool>,
    pub checksum_spec: Option<ChecksumSpec>,
    pub byte_map: Option<ByteRangeSnapshot>,
    pub retries: u32,
    pub last_error: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Persisted `LinkGrabber` staged link row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct StagedLinkRecord {
    pub id: String,
    pub package_name: String,
    pub download_folder: String,
    pub link: GrabbedLink,
    pub created_at: i64,
}

/// Async SQLite repository backed by pure-Rust `turso`.
pub struct QueueStore {
    _db: Database,
    conn: Connection,
    secret_key: [u8; 32],
}

impl QueueStore {
    /// Opens (or creates) a persistent local `turso` database at `path` and applies migrations.
    pub async fn open_local(path: &Path) -> Result<Self, StorageError> {
        let key_dir = match path.parent() {
            Some(parent) if !parent.as_os_str().is_empty() => {
                std::fs::create_dir_all(parent)?;
                parent
            }
            _ => Path::new("."),
        };
        let secret_key = accounts::load_or_create_key(key_dir)?;
        let path_str = path.to_string_lossy().into_owned();
        let db = Builder::new_local(&path_str).build().await?;
        let conn = db.connect()?;
        let store = Self {
            _db: db,
            conn,
            secret_key,
        };
        store.init_schema().await?;
        Ok(store)
    }

    /// Opens an ephemeral in-memory `turso` database (for tests and dry runs).
    pub async fn open_in_memory() -> Result<Self, StorageError> {
        let secret_key = accounts::random_key()?;
        let db = Builder::new_local(":memory:").build().await?;
        let conn = db.connect()?;
        let store = Self {
            _db: db,
            conn,
            secret_key,
        };
        store.init_schema().await?;
        Ok(store)
    }

    async fn init_schema(&self) -> Result<(), StorageError> {
        const DDL: &[&str] = &[
            "CREATE TABLE IF NOT EXISTS schema_migrations (
                version INTEGER PRIMARY KEY,
                applied_at INTEGER NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS download_packages (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                download_folder TEXT NOT NULL,
                comment TEXT,
                created_at INTEGER NOT NULL,
                sort_order INTEGER NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS download_items (
                id TEXT PRIMARY KEY,
                package_id TEXT NOT NULL,
                url TEXT NOT NULL,
                host TEXT NOT NULL,
                filename TEXT NOT NULL,
                final_size INTEGER,
                status TEXT NOT NULL,
                priority INTEGER NOT NULL,
                enabled INTEGER NOT NULL,
                auto_extract INTEGER,
                checksum_spec TEXT,
                byte_map_json TEXT,
                retries INTEGER NOT NULL,
                last_error TEXT,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL
            )",
            "CREATE INDEX IF NOT EXISTS idx_download_items_package
                ON download_items (package_id)",
            "CREATE TABLE IF NOT EXISTS grabbed_links (
                id TEXT PRIMARY KEY,
                package_name TEXT NOT NULL,
                download_folder TEXT NOT NULL,
                link_json TEXT NOT NULL,
                created_at INTEGER NOT NULL
            )",
            "CREATE TABLE IF NOT EXISTS app_settings (
                key TEXT PRIMARY KEY,
                value_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )",
        ];

        for stmt in DDL {
            self.conn.execute(stmt, ()).await?;
        }
        self.conn
            .execute(
                "INSERT OR IGNORE INTO schema_migrations (version, applied_at) VALUES (?1, ?2)",
                params_from_iter([Value::Integer(1), Value::Integer(0)]),
            )
            .await?;
        // v2: container-supplied archive passwords per package.
        self.apply_migration(
            2,
            "ALTER TABLE download_packages ADD COLUMN passwords_json TEXT",
        )
        .await?;
        // v3: hoster accounts with sealed passwords (ADR-020).
        self.apply_migration(
            3,
            "CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                hoster TEXT NOT NULL,
                username TEXT NOT NULL,
                enabled INTEGER NOT NULL,
                status TEXT NOT NULL,
                premium INTEGER,
                expires_at INTEGER,
                traffic_left INTEGER,
                last_error TEXT,
                nonce BLOB NOT NULL,
                sealed_password BLOB NOT NULL,
                created_at INTEGER NOT NULL
            )",
        )
        .await?;
        // v4/v5: sealed login session per account (ADR-030).
        self.apply_migration(4, "ALTER TABLE accounts ADD COLUMN session_nonce BLOB")
            .await?;
        self.apply_migration(5, "ALTER TABLE accounts ADD COLUMN sealed_session BLOB")
            .await?;
        // v6: multihost account host list, plaintext (ADR-030).
        self.apply_migration(6, "ALTER TABLE accounts ADD COLUMN hosts_json TEXT")
            .await?;
        // v7: user-chosen LinkGrabber package order; NULL sorts first, by created_at.
        self.apply_migration(7, "ALTER TABLE grabbed_links ADD COLUMN sort_order INTEGER")
            .await?;
        // v8/v9: user-chosen file order inside a package; NULL sorts after ordered files.
        self.apply_migration(8, "ALTER TABLE grabbed_links ADD COLUMN item_order INTEGER")
            .await?;
        self.apply_migration(
            9,
            "ALTER TABLE download_items ADD COLUMN sort_order INTEGER",
        )
        .await?;
        Ok(())
    }

    async fn apply_migration(&self, version: i64, sql: &str) -> Result<(), StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT 1 FROM schema_migrations WHERE version = ?1",
                params_from_iter([Value::Integer(version)]),
            )
            .await?;
        if rows.next().await?.is_none() {
            drop(rows);
            self.conn.execute(sql, ()).await?;
            self.conn
                .execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (?1, 0)",
                    params_from_iter([Value::Integer(version)]),
                )
                .await?;
        }
        Ok(())
    }

    pub async fn upsert_package(&self, pkg: &DownloadPackageRecord) -> Result<(), StorageError> {
        self.conn
            .execute(
                "INSERT OR REPLACE INTO download_packages
                 (id, name, download_folder, comment, created_at, sort_order, passwords_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params_from_iter([
                    Value::Text(pkg.id.clone()),
                    Value::Text(pkg.name.clone()),
                    Value::Text(pkg.download_folder.clone()),
                    opt_text(pkg.comment.as_deref()),
                    Value::Integer(pkg.created_at),
                    Value::Integer(pkg.sort_order),
                    Value::Text(serde_json::to_string(&pkg.passwords)?),
                ]),
            )
            .await?;
        Ok(())
    }

    pub async fn list_packages(&self) -> Result<Vec<DownloadPackageRecord>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, name, download_folder, comment, created_at, sort_order, passwords_json
                 FROM download_packages
                 ORDER BY sort_order ASC, created_at ASC, id ASC",
                (),
            )
            .await?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().await? {
            out.push(DownloadPackageRecord {
                id: col_text(&row, 0)?,
                name: col_text(&row, 1)?,
                download_folder: col_text(&row, 2)?,
                comment: col_opt_text(&row, 3)?,
                created_at: col_i64(&row, 4)?,
                sort_order: col_i64(&row, 5)?,
                passwords: col_opt_text(&row, 6)?
                    .map(|json| serde_json::from_str(&json))
                    .transpose()?
                    .unwrap_or_default(),
            });
        }
        Ok(out)
    }

    /// Updates `sort_order` on `download_packages` according to `ordered_ids`, keeping unlisted
    /// packages at the end in their existing order.
    pub async fn reorder_packages(&self, ordered_ids: &[String]) -> Result<(), StorageError> {
        let existing: Vec<String> = self
            .list_packages()
            .await?
            .into_iter()
            .map(|p| p.id)
            .collect();
        let mut final_order: Vec<String> = Vec::with_capacity(existing.len());
        for id in ordered_ids {
            if existing.contains(id) && !final_order.contains(id) {
                final_order.push(id.clone());
            }
        }
        for id in existing {
            if !final_order.contains(&id) {
                final_order.push(id);
            }
        }
        for (idx, id) in final_order.into_iter().enumerate() {
            let order = i64::try_from(idx).unwrap_or(i64::MAX);
            self.conn
                .execute(
                    "UPDATE download_packages SET sort_order = ?1 WHERE id = ?2",
                    params_from_iter([Value::Integer(order), Value::Text(id)]),
                )
                .await?;
        }
        Ok(())
    }

    /// Deletes a package and cascades removal of all its child `download_items`.
    pub async fn delete_package(&self, package_id: &str) -> Result<(), StorageError> {
        self.conn
            .execute(
                "DELETE FROM download_items WHERE package_id = ?1",
                params_from_iter([Value::Text(package_id.to_owned())]),
            )
            .await?;
        self.conn
            .execute(
                "DELETE FROM download_packages WHERE id = ?1",
                params_from_iter([Value::Text(package_id.to_owned())]),
            )
            .await?;
        Ok(())
    }

    pub async fn upsert_item(&self, item: &DownloadItemRecord) -> Result<(), StorageError> {
        let checksum_text = item.checksum_spec.as_ref().map(ChecksumSpec::export_string);
        let byte_map_json = item
            .byte_map
            .as_ref()
            .map(serde_json::to_string)
            .transpose()?;
        let final_size_val = item
            .final_size
            .map(i64::try_from)
            .transpose()
            .map_err(|_| StorageError::InvalidData("final_size exceeds i64::MAX".to_owned()))?;

        // INSERT OR REPLACE drops unlisted columns, so carry the file order over.
        let sort_order = self
            .opt_i64_by_id(
                "SELECT sort_order FROM download_items WHERE id = ?1",
                &item.id,
            )
            .await?;
        self.conn
            .execute(
                "INSERT OR REPLACE INTO download_items
                 (id, package_id, url, host, filename, final_size, status, priority, enabled,
                  auto_extract, checksum_spec, byte_map_json, retries, last_error, created_at, updated_at,
                  sort_order)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)",
                params_from_iter([
                    Value::Text(item.id.clone()),
                    Value::Text(item.package_id.clone()),
                    Value::Text(item.url.clone()),
                    Value::Text(item.host.clone()),
                    Value::Text(item.filename.clone()),
                    opt_int(final_size_val),
                    Value::Text(item.status.as_str().to_owned()),
                    Value::Integer(i64::from(item.priority)),
                    Value::Integer(i64::from(item.enabled)),
                    opt_int(item.auto_extract.map(i64::from)),
                    opt_text(checksum_text.as_deref()),
                    opt_text(byte_map_json.as_deref()),
                    Value::Integer(i64::from(item.retries)),
                    opt_text(item.last_error.as_deref()),
                    Value::Integer(item.created_at),
                    Value::Integer(item.updated_at),
                    opt_int(sort_order),
                ]),
            )
            .await?;
        Ok(())
    }

    pub async fn get_item(
        &self,
        item_id: &str,
    ) -> Result<Option<DownloadItemRecord>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, package_id, url, host, filename, final_size, status, priority,
                        enabled, auto_extract, checksum_spec, byte_map_json, retries,
                        last_error, created_at, updated_at
                 FROM download_items WHERE id = ?1",
                params_from_iter([Value::Text(item_id.to_owned())]),
            )
            .await?;
        match rows.next().await? {
            Some(row) => Ok(Some(row_to_item(&row)?)),
            None => Ok(None),
        }
    }

    pub async fn list_items_by_package(
        &self,
        package_id: &str,
    ) -> Result<Vec<DownloadItemRecord>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, package_id, url, host, filename, final_size, status, priority,
                        enabled, auto_extract, checksum_spec, byte_map_json, retries,
                        last_error, created_at, updated_at
                 FROM download_items
                 WHERE package_id = ?1
                 ORDER BY priority DESC, COALESCE(sort_order, 9223372036854775807), created_at ASC, id ASC",
                params_from_iter([Value::Text(package_id.to_owned())]),
            )
            .await?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().await? {
            out.push(row_to_item(&row)?);
        }
        Ok(out)
    }

    pub async fn update_item_status(
        &self,
        item_id: &str,
        status: DownloadStatus,
        last_error: Option<&str>,
        updated_at: i64,
    ) -> Result<(), StorageError> {
        self.conn
            .execute(
                "UPDATE download_items
                 SET status = ?1, last_error = ?2, updated_at = ?3
                 WHERE id = ?4",
                params_from_iter([
                    Value::Text(status.as_str().to_owned()),
                    opt_text(last_error),
                    Value::Integer(updated_at),
                    Value::Text(item_id.to_owned()),
                ]),
            )
            .await?;
        Ok(())
    }

    pub async fn save_byte_map(
        &self,
        item_id: &str,
        snapshot: &ByteRangeSnapshot,
        updated_at: i64,
    ) -> Result<(), StorageError> {
        let json = serde_json::to_string(snapshot)?;
        self.conn
            .execute(
                "UPDATE download_items SET byte_map_json = ?1, updated_at = ?2 WHERE id = ?3",
                params_from_iter([
                    Value::Text(json),
                    Value::Integer(updated_at),
                    Value::Text(item_id.to_owned()),
                ]),
            )
            .await?;
        Ok(())
    }

    pub async fn load_byte_map(
        &self,
        item_id: &str,
    ) -> Result<Option<ByteRangeSnapshot>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT byte_map_json FROM download_items WHERE id = ?1",
                params_from_iter([Value::Text(item_id.to_owned())]),
            )
            .await?;
        let Some(row) = rows.next().await? else {
            return Ok(None);
        };
        let Some(raw) = col_opt_text(&row, 0)? else {
            return Ok(None);
        };
        Ok(Some(serde_json::from_str(&raw)?))
    }

    pub async fn delete_item(&self, item_id: &str) -> Result<(), StorageError> {
        self.conn
            .execute(
                "DELETE FROM download_items WHERE id = ?1",
                params_from_iter([Value::Text(item_id.to_owned())]),
            )
            .await?;
        Ok(())
    }

    pub async fn upsert_staged_link(&self, record: &StagedLinkRecord) -> Result<(), StorageError> {
        let link_json = serde_json::to_string(&record.link)?;
        let sort_order = self.staged_sort_order(record).await?;
        let item_order = self
            .opt_i64_by_id(
                "SELECT item_order FROM grabbed_links WHERE id = ?1",
                &record.id,
            )
            .await?;
        self.conn
            .execute(
                "INSERT OR REPLACE INTO grabbed_links
                 (id, package_name, download_folder, link_json, created_at, sort_order, item_order)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params_from_iter([
                    Value::Text(record.id.clone()),
                    Value::Text(record.package_name.clone()),
                    Value::Text(record.download_folder.clone()),
                    Value::Text(link_json),
                    Value::Integer(record.created_at),
                    sort_order.map_or(Value::Null, Value::Integer),
                    opt_int(item_order),
                ]),
            )
            .await?;
        Ok(())
    }

    /// Keeps a link's own position, else joins its package's, else goes last once any order exists.
    async fn staged_sort_order(
        &self,
        record: &StagedLinkRecord,
    ) -> Result<Option<i64>, StorageError> {
        let queries = [
            (
                "SELECT sort_order FROM grabbed_links WHERE id = ?1",
                record.id.clone(),
            ),
            (
                "SELECT MIN(sort_order) FROM grabbed_links WHERE package_name = ?1",
                record.package_name.clone(),
            ),
        ];
        for (sql, arg) in queries {
            let mut rows = self
                .conn
                .query(sql, params_from_iter([Value::Text(arg)]))
                .await?;
            if let Some(row) = rows.next().await?
                && let Some(order) = col_opt_i64(&row, 0)?
            {
                return Ok(Some(order));
            }
        }
        let mut rows = self
            .conn
            .query("SELECT MAX(sort_order) FROM grabbed_links", ())
            .await?;
        Ok(match rows.next().await? {
            Some(row) => col_opt_i64(&row, 0)?.map(|max| max.saturating_add(1)),
            None => None,
        })
    }

    /// The single nullable integer `sql` (one `?1` id parameter) selects, if the row exists.
    async fn opt_i64_by_id(&self, sql: &str, id: &str) -> Result<Option<i64>, StorageError> {
        let mut rows = self
            .conn
            .query(sql, params_from_iter([Value::Text(id.to_owned())]))
            .await?;
        match rows.next().await? {
            Some(row) => col_opt_i64(&row, 0),
            None => Ok(None),
        }
    }

    /// Stores `ids` as the file order (by position); callers pass whole packages.
    pub async fn reorder_items(&self, ids: &[String]) -> Result<(), StorageError> {
        self.set_order(
            "UPDATE download_items SET sort_order = ?1 WHERE id = ?2",
            ids,
        )
        .await
    }

    /// Stores `ids` as the `LinkGrabber` file order (by position); callers pass whole packages.
    pub async fn reorder_staged_links(&self, ids: &[String]) -> Result<(), StorageError> {
        self.set_order(
            "UPDATE grabbed_links SET item_order = ?1 WHERE id = ?2",
            ids,
        )
        .await
    }

    async fn set_order(&self, sql: &str, ids: &[String]) -> Result<(), StorageError> {
        for (idx, id) in ids.iter().enumerate() {
            self.conn
                .execute(
                    sql,
                    params_from_iter([
                        Value::Integer(i64::try_from(idx).unwrap_or(i64::MAX)),
                        Value::Text(id.clone()),
                    ]),
                )
                .await?;
        }
        Ok(())
    }

    /// Sets the `LinkGrabber` package order by name; unlisted packages follow in their current order.
    pub async fn reorder_staged_packages(
        &self,
        ordered_names: &[String],
    ) -> Result<(), StorageError> {
        let mut names: Vec<String> = Vec::new();
        for name in ordered_names {
            if !names.contains(name) {
                names.push(name.clone());
            }
        }
        for record in self.list_staged_links().await? {
            if !names.contains(&record.package_name) {
                names.push(record.package_name);
            }
        }
        for (idx, name) in names.into_iter().enumerate() {
            self.conn
                .execute(
                    "UPDATE grabbed_links SET sort_order = ?1 WHERE package_name = ?2",
                    params_from_iter([
                        Value::Integer(i64::try_from(idx).unwrap_or(i64::MAX)),
                        Value::Text(name),
                    ]),
                )
                .await?;
        }
        Ok(())
    }

    pub async fn list_staged_links(&self) -> Result<Vec<StagedLinkRecord>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, package_name, download_folder, link_json, created_at
                 FROM grabbed_links
                 ORDER BY sort_order ASC, COALESCE(item_order, 9223372036854775807),
                          created_at ASC, id ASC",
                (),
            )
            .await?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().await? {
            let link_json = col_text(&row, 3)?;
            out.push(StagedLinkRecord {
                id: col_text(&row, 0)?,
                package_name: col_text(&row, 1)?,
                download_folder: col_text(&row, 2)?,
                link: serde_json::from_str(&link_json)?,
                created_at: col_i64(&row, 4)?,
            });
        }
        Ok(out)
    }

    pub async fn get_staged_link(
        &self,
        id: &str,
    ) -> Result<Option<StagedLinkRecord>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, package_name, download_folder, link_json, created_at
                 FROM grabbed_links WHERE id = ?1",
                params_from_iter([Value::Text(id.to_owned())]),
            )
            .await?;
        let Some(row) = rows.next().await? else {
            return Ok(None);
        };
        let link_json = col_text(&row, 3)?;
        Ok(Some(StagedLinkRecord {
            id: col_text(&row, 0)?,
            package_name: col_text(&row, 1)?,
            download_folder: col_text(&row, 2)?,
            link: serde_json::from_str(&link_json)?,
            created_at: col_i64(&row, 4)?,
        }))
    }

    pub async fn delete_staged_links(&self, ids: &[String]) -> Result<(), StorageError> {
        for id in ids {
            self.conn
                .execute(
                    "DELETE FROM grabbed_links WHERE id = ?1",
                    params_from_iter([Value::Text(id.clone())]),
                )
                .await?;
        }
        Ok(())
    }

    pub async fn clear_staged_links(&self) -> Result<(), StorageError> {
        self.conn.execute("DELETE FROM grabbed_links", ()).await?;
        Ok(())
    }

    pub async fn save_config(
        &self,
        config: &AppConfig,
        updated_at: i64,
    ) -> Result<(), StorageError> {
        let json = serde_json::to_string(config)?;
        self.conn
            .execute(
                "INSERT OR REPLACE INTO app_settings (key, value_json, updated_at)
                 VALUES (?1, ?2, ?3)",
                params_from_iter([
                    Value::Text("app_config".to_owned()),
                    Value::Text(json),
                    Value::Integer(updated_at),
                ]),
            )
            .await?;
        Ok(())
    }

    pub async fn load_config(&self) -> Result<AppConfig, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT value_json FROM app_settings WHERE key = ?1",
                params_from_iter([Value::Text("app_config".to_owned())]),
            )
            .await?;
        let Some(row) = rows.next().await? else {
            return Ok(AppConfig::default());
        };
        let raw = col_text(&row, 0)?;
        Ok(serde_json::from_str(&raw)?)
    }
}

fn opt_text(val: Option<&str>) -> Value {
    match val {
        Some(s) => Value::Text(s.to_owned()),
        None => Value::Null,
    }
}

const fn opt_int(val: Option<i64>) -> Value {
    match val {
        Some(i) => Value::Integer(i),
        None => Value::Null,
    }
}

fn col_text(row: &Row, idx: usize) -> Result<String, StorageError> {
    match row.get_value(idx)? {
        Value::Text(s) => Ok(s),
        other => Err(StorageError::InvalidData(format!(
            "column {idx}: expected TEXT, got {other:?}"
        ))),
    }
}

fn col_opt_text(row: &Row, idx: usize) -> Result<Option<String>, StorageError> {
    match row.get_value(idx)? {
        Value::Null => Ok(None),
        Value::Text(s) => Ok(Some(s)),
        other => Err(StorageError::InvalidData(format!(
            "column {idx}: expected TEXT or NULL, got {other:?}"
        ))),
    }
}

fn col_i64(row: &Row, idx: usize) -> Result<i64, StorageError> {
    match row.get_value(idx)? {
        Value::Integer(i) => Ok(i),
        other => Err(StorageError::InvalidData(format!(
            "column {idx}: expected INTEGER, got {other:?}"
        ))),
    }
}

fn col_opt_i64(row: &Row, idx: usize) -> Result<Option<i64>, StorageError> {
    match row.get_value(idx)? {
        Value::Null => Ok(None),
        Value::Integer(i) => Ok(Some(i)),
        other => Err(StorageError::InvalidData(format!(
            "column {idx}: expected INTEGER or NULL, got {other:?}"
        ))),
    }
}

fn row_to_item(row: &Row) -> Result<DownloadItemRecord, StorageError> {
    let final_size = col_opt_i64(row, 5)?
        .map(u64::try_from)
        .transpose()
        .map_err(|_| StorageError::InvalidData("negative final_size".to_owned()))?;
    let status = DownloadStatus::parse(&col_text(row, 6)?)?;
    let priority = i8::try_from(col_i64(row, 7)?)
        .map_err(|_| StorageError::InvalidData("priority out of i8 range".to_owned()))?;
    let enabled = col_i64(row, 8)? != 0;
    let auto_extract = col_opt_i64(row, 9)?.map(|v| v != 0);
    let checksum_spec = col_opt_text(row, 10)?
        .map(|s| ChecksumSpec::import_string(&s))
        .transpose()
        .map_err(|err| StorageError::InvalidData(err.to_string()))?;
    let byte_map = col_opt_text(row, 11)?
        .map(|s| serde_json::from_str::<ByteRangeSnapshot>(&s))
        .transpose()?;
    let retries = u32::try_from(col_i64(row, 12)?)
        .map_err(|_| StorageError::InvalidData("retries out of u32 range".to_owned()))?;

    Ok(DownloadItemRecord {
        id: col_text(row, 0)?,
        package_id: col_text(row, 1)?,
        url: col_text(row, 2)?,
        host: col_text(row, 3)?,
        filename: col_text(row, 4)?,
        final_size,
        status,
        priority,
        enabled,
        auto_extract,
        checksum_spec,
        byte_map,
        retries,
        last_error: col_opt_text(row, 13)?,
        created_at: col_i64(row, 14)?,
        updated_at: col_i64(row, 15)?,
    })
}
