//! Encrypted hoster account storage at rest (ADR-020).

use std::fs::OpenOptions;
use std::io::{self, Write};
use std::path::Path;

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use fetchdeck_plugin_rt::Credentials;
use serde::{Deserialize, Serialize};
use turso::{Row, Value, params_from_iter};

use super::{
    QueueStore, StorageError, col_i64, col_opt_i64, col_opt_text, col_text, opt_int, opt_text,
};

const SECRET_KEY_FILE: &str = "secret.key";
const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 12;

/// Health state of a stored hoster account.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    Unchecked,
    Valid,
    Invalid,
    QuotaExhausted,
    Expired,
}

impl AccountStatus {
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Unchecked => "unchecked",
            Self::Valid => "valid",
            Self::Invalid => "invalid",
            Self::QuotaExhausted => "quota_exhausted",
            Self::Expired => "expired",
        }
    }

    pub fn parse(raw: &str) -> Result<Self, StorageError> {
        match raw {
            "unchecked" => Ok(Self::Unchecked),
            "valid" => Ok(Self::Valid),
            "invalid" => Ok(Self::Invalid),
            "quota_exhausted" => Ok(Self::QuotaExhausted),
            "expired" => Ok(Self::Expired),
            other => Err(StorageError::InvalidData(format!(
                "unknown account status: {other}"
            ))),
        }
    }
}

/// Public, password-free view of a stored hoster account.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AccountView {
    pub id: String,
    pub hoster: String,
    pub username: String,
    pub enabled: bool,
    pub status: AccountStatus,
    pub premium: Option<bool>,
    pub expires_at: Option<i64>,
    pub traffic_left_bytes: Option<u64>,
    pub last_error: Option<String>,
    /// Domains a multihost account covers (from its last login); empty for hoster accounts.
    #[serde(default)]
    pub hosts: Vec<String>,
}

pub(super) fn random_key() -> Result<[u8; KEY_LEN], StorageError> {
    let mut key = [0u8; KEY_LEN];
    getrandom::fill(&mut key).map_err(|_| StorageError::Crypto("failed to read OS RNG"))?;
    Ok(key)
}

/// Loads `<dir>/secret.key` (32 hex-encoded bytes), or creates it with owner-only permissions.
/// Rejects malformed files instead of regenerating them (which would orphan stored passwords).
pub(super) fn load_or_create_key(dir: &Path) -> Result<[u8; KEY_LEN], StorageError> {
    let path = dir.join(SECRET_KEY_FILE);
    match std::fs::read_to_string(&path) {
        Ok(raw) => {
            let trimmed = raw.trim();
            let decoded = hex::decode(trimmed)
                .map_err(|_| StorageError::InvalidData("secret.key is not valid hex".to_owned()))?;
            let key: [u8; KEY_LEN] = decoded.try_into().map_err(|_| {
                StorageError::InvalidData("secret.key must be 32 hex-encoded bytes".to_owned())
            })?;
            Ok(key)
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            if !dir.as_os_str().is_empty() {
                std::fs::create_dir_all(dir)?;
            }
            let key = random_key()?;
            let encoded = hex::encode(key);
            let mut opts = OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            // On Windows, rely on the per-user data directory ACL.
            let mut file = opts.open(&path)?;
            file.write_all(encoded.as_bytes())?;
            file.write_all(b"\n")?;
            Ok(key)
        }
        Err(err) => Err(StorageError::Io(err)),
    }
}

pub(crate) fn seal_password(
    key: &[u8; KEY_LEN],
    account_id: &str,
    plaintext: &str,
) -> Result<([u8; NONCE_LEN], Vec<u8>), StorageError> {
    let mut nonce = [0u8; NONCE_LEN];
    getrandom::fill(&mut nonce).map_err(|_| StorageError::Crypto("failed to generate nonce"))?;
    let cipher = ChaCha20Poly1305::new(key.into());
    let ciphertext = cipher
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: plaintext.as_bytes(),
                aad: account_id.as_bytes(),
            },
        )
        .map_err(|_| StorageError::Crypto("failed to seal secret"))?;
    Ok((nonce, ciphertext))
}

pub(crate) fn open_password(
    key: &[u8; KEY_LEN],
    account_id: &str,
    nonce: &[u8],
    ciphertext: &[u8],
) -> Result<String, StorageError> {
    if nonce.len() != NONCE_LEN {
        return Err(StorageError::Crypto("invalid nonce length"));
    }
    let cipher = ChaCha20Poly1305::new(key.into());
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad: account_id.as_bytes(),
            },
        )
        .map_err(|_| StorageError::Crypto("failed to decrypt secret"))?;
    String::from_utf8(plaintext)
        .map_err(|_| StorageError::Crypto("decrypted secret is not valid UTF-8"))
}

impl QueueStore {
    pub async fn insert_account(
        &self,
        id: &str,
        hoster: &str,
        username: &str,
        password: &str,
        created_at: i64,
    ) -> Result<AccountView, StorageError> {
        let (nonce, sealed) = seal_password(&self.secret_key, id, password)?;
        self.conn
            .execute(
                "INSERT INTO accounts
                 (id, hoster, username, enabled, status, premium, expires_at, traffic_left,
                  last_error, nonce, sealed_password, created_at)
                 VALUES (?1, ?2, ?3, 1, ?4, NULL, NULL, NULL, NULL, ?5, ?6, ?7)",
                params_from_iter([
                    Value::Text(id.to_owned()),
                    Value::Text(hoster.to_owned()),
                    Value::Text(username.to_owned()),
                    Value::Text(AccountStatus::Unchecked.as_str().to_owned()),
                    Value::Blob(nonce.to_vec()),
                    Value::Blob(sealed),
                    Value::Integer(created_at),
                ]),
            )
            .await?;
        Ok(AccountView {
            id: id.to_owned(),
            hoster: hoster.to_owned(),
            username: username.to_owned(),
            enabled: true,
            status: AccountStatus::Unchecked,
            premium: None,
            expires_at: None,
            traffic_left_bytes: None,
            last_error: None,
            hosts: Vec::new(),
        })
    }

    pub async fn list_accounts(&self) -> Result<Vec<AccountView>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, hoster, username, enabled, status, premium, expires_at, traffic_left, last_error,
                        hosts_json
                 FROM accounts
                 ORDER BY created_at ASC, rowid ASC",
                (),
            )
            .await?;
        let mut out = Vec::new();
        while let Some(row) = rows.next().await? {
            out.push(row_to_account_view(&row)?);
        }
        Ok(out)
    }

    pub async fn get_account(&self, id: &str) -> Result<Option<AccountView>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT id, hoster, username, enabled, status, premium, expires_at, traffic_left, last_error,
                        hosts_json
                 FROM accounts
                 WHERE id = ?1",
                params_from_iter([Value::Text(id.to_owned())]),
            )
            .await?;
        match rows.next().await? {
            Some(row) => Ok(Some(row_to_account_view(&row)?)),
            None => Ok(None),
        }
    }

    pub async fn account_credentials(&self, id: &str) -> Result<Option<Credentials>, StorageError> {
        let mut rows = self
            .conn
            .query(
                "SELECT username, nonce, sealed_password, session_nonce, sealed_session
                 FROM accounts WHERE id = ?1",
                params_from_iter([Value::Text(id.to_owned())]),
            )
            .await?;
        let Some(row) = rows.next().await? else {
            return Ok(None);
        };
        let username = col_text(&row, 0)?;
        let nonce = col_blob(&row, 1)?;
        let sealed = col_blob(&row, 2)?;
        let password = open_password(&self.secret_key, id, &nonce, &sealed)?;
        let session = match (row.get_value(3)?, row.get_value(4)?) {
            // An unreadable session only costs a fresh login; the password still works.
            (Value::Blob(nonce), Value::Blob(sealed)) => open_password(
                &self.secret_key,
                &session_aad(id),
                &nonce,
                &sealed,
            )
            .inspect_err(
                |err| tracing::warn!(%err, account_id = id, "dropping unreadable account session"),
            )
            .ok(),
            _ => None,
        };
        Ok(Some(Credentials {
            username,
            password,
            session,
        }))
    }

    /// Seals and stores the account's login session (fresh nonce), or clears it with `None`.
    pub async fn set_account_session(
        &self,
        id: &str,
        session: Option<&str>,
    ) -> Result<(), StorageError> {
        let (nonce, sealed) = match session {
            Some(plain) => {
                let (nonce, sealed) = seal_password(&self.secret_key, &session_aad(id), plain)?;
                (Value::Blob(nonce.to_vec()), Value::Blob(sealed))
            }
            None => (Value::Null, Value::Null),
        };
        self.conn
            .execute(
                "UPDATE accounts SET session_nonce = ?1, sealed_session = ?2 WHERE id = ?3",
                params_from_iter([nonce, sealed, Value::Text(id.to_owned())]),
            )
            .await?;
        Ok(())
    }

    pub async fn update_account_status(
        &self,
        id: &str,
        status: AccountStatus,
        premium: Option<bool>,
        expires_at: Option<i64>,
        traffic_left_bytes: Option<u64>,
        last_error: Option<&str>,
    ) -> Result<Option<AccountView>, StorageError> {
        let traffic = traffic_left_bytes
            .map(i64::try_from)
            .transpose()
            .map_err(|_| StorageError::InvalidData("traffic_left exceeds i64::MAX".to_owned()))?;
        self.conn
            .execute(
                "UPDATE accounts
                 SET status = ?1, premium = ?2, expires_at = ?3, traffic_left = ?4, last_error = ?5
                 WHERE id = ?6",
                params_from_iter([
                    Value::Text(status.as_str().to_owned()),
                    opt_int(premium.map(i64::from)),
                    opt_int(expires_at),
                    opt_int(traffic),
                    opt_text(last_error),
                    Value::Text(id.to_owned()),
                ]),
            )
            .await?;
        self.get_account(id).await
    }

    /// Replaces the multihost account's covered domains (refreshed on each login).
    pub async fn set_account_hosts(&self, id: &str, hosts: &[String]) -> Result<(), StorageError> {
        self.conn
            .execute(
                "UPDATE accounts SET hosts_json = ?1 WHERE id = ?2",
                params_from_iter([
                    Value::Text(serde_json::to_string(hosts)?),
                    Value::Text(id.to_owned()),
                ]),
            )
            .await?;
        Ok(())
    }

    pub async fn set_account_enabled(&self, id: &str, enabled: bool) -> Result<bool, StorageError> {
        let changed = self
            .conn
            .execute(
                "UPDATE accounts SET enabled = ?1 WHERE id = ?2",
                params_from_iter([
                    Value::Integer(i64::from(enabled)),
                    Value::Text(id.to_owned()),
                ]),
            )
            .await?;
        Ok(changed > 0)
    }

    pub async fn delete_account(&self, id: &str) -> Result<bool, StorageError> {
        let changed = self
            .conn
            .execute(
                "DELETE FROM accounts WHERE id = ?1",
                params_from_iter([Value::Text(id.to_owned())]),
            )
            .await?;
        Ok(changed > 0)
    }
}

fn session_aad(id: &str) -> String {
    format!("{id}:session")
}

fn col_blob(row: &Row, idx: usize) -> Result<Vec<u8>, StorageError> {
    match row.get_value(idx)? {
        Value::Blob(bytes) => Ok(bytes),
        other => Err(StorageError::InvalidData(format!(
            "column {idx}: expected BLOB, got {other:?}"
        ))),
    }
}

fn row_to_account_view(row: &Row) -> Result<AccountView, StorageError> {
    let traffic_left_bytes = col_opt_i64(row, 7)?
        .map(u64::try_from)
        .transpose()
        .map_err(|_| StorageError::InvalidData("negative traffic_left".to_owned()))?;
    Ok(AccountView {
        id: col_text(row, 0)?,
        hoster: col_text(row, 1)?,
        username: col_text(row, 2)?,
        enabled: col_i64(row, 3)? != 0,
        status: AccountStatus::parse(&col_text(row, 4)?)?,
        premium: col_opt_i64(row, 5)?.map(|v| v != 0),
        expires_at: col_opt_i64(row, 6)?,
        traffic_left_bytes,
        last_error: col_opt_text(row, 8)?,
        hosts: col_opt_text(row, 9)?
            .map(|json| serde_json::from_str(&json))
            .transpose()?
            .unwrap_or_default(),
    })
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    use super::*;

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_or(0, |d| d.as_nanos());
        let dir = std::env::temp_dir().join(format!(
            "fetchdeck_accounts_{tag}_{}_{nanos}",
            std::process::id()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[test]
    fn seal_open_round_trip_and_tamper_rejection() {
        let key = random_key().expect("key");
        let (nonce, ciphertext) =
            seal_password(&key, "acc-1", "correct-horse-battery").expect("seal");
        let opened = open_password(&key, "acc-1", &nonce, &ciphertext).expect("open");
        assert_eq!(opened, "correct-horse-battery");

        // Tampered ciphertext fails.
        let mut bad_ct = ciphertext.clone();
        bad_ct[0] ^= 0xff;
        assert!(matches!(
            open_password(&key, "acc-1", &nonce, &bad_ct),
            Err(StorageError::Crypto(_))
        ));

        // Tampered nonce fails.
        let mut bad_nonce = nonce;
        bad_nonce[0] ^= 0x01;
        assert!(matches!(
            open_password(&key, "acc-1", &bad_nonce, &ciphertext),
            Err(StorageError::Crypto(_))
        ));

        // Different AAD (other account id) fails.
        assert!(matches!(
            open_password(&key, "acc-2", &nonce, &ciphertext),
            Err(StorageError::Crypto(_))
        ));
    }

    #[tokio::test]
    async fn local_store_never_writes_plaintext_password_to_disk() {
        let dir = temp_dir("at_rest");
        let db_path = dir.join("queue.db");
        let secret = "UNIQUE_PLAINTEXT_SECRET_PW_7313_XYZ";
        {
            let store = QueueStore::open_local(&db_path).await.expect("open local");
            let view = store
                .insert_account("acc-1", "test.account-hoster", "alice", secret, 100)
                .await
                .expect("insert");
            assert_eq!(view.status, AccountStatus::Unchecked);
            let creds = store
                .account_credentials("acc-1")
                .await
                .expect("creds")
                .expect("present");
            assert_eq!(creds.username, "alice");
            assert_eq!(creds.password, secret);
        }

        // Scan raw bytes of every file in the directory (DB, WAL/journal, secret.key).
        let needle = secret.as_bytes();
        let mut scanned = 0;
        for entry in std::fs::read_dir(&dir).expect("read dir") {
            let path = entry.expect("entry").path();
            if path.is_file() {
                let bytes = std::fs::read(&path).expect("read file");
                assert!(
                    !bytes.windows(needle.len()).any(|w| w == needle),
                    "plaintext password found in {}",
                    path.display()
                );
                scanned += 1;
            }
        }
        assert!(
            scanned >= 2,
            "expected db and secret.key, scanned {scanned}"
        );

        // Reopening with the same secret.key still decrypts the password.
        {
            let reopened = QueueStore::open_local(&db_path).await.expect("reopen");
            let creds = reopened
                .account_credentials("acc-1")
                .await
                .expect("creds")
                .expect("present");
            assert_eq!(creds.password, secret);
        }

        // Malformed secret.key is rejected rather than silently regenerated.
        std::fs::write(dir.join("secret.key"), "not-valid-hex\n").expect("corrupt key");
        assert!(QueueStore::open_local(&db_path).await.is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
