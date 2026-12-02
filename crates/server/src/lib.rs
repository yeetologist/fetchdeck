//! HTTP JSON + SSE remote API server for `FetchDeck` (ADR-018, ADR-019).

pub mod clicknload;

pub use clicknload::spawn_clicknload;

use std::convert::Infallible;
use std::fs::OpenOptions;
use std::io::{self, Write};
use std::net::SocketAddr;
use std::path::{Path, PathBuf};

use axum::body::Bytes;
use axum::extract::{Path as AxumPath, Request, State};
use axum::http::header::AUTHORIZATION;
use axum::http::{HeaderMap, StatusCode};
use axum::middleware::{self, Next};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use fetchdeck_core::client::{
    CaptchaRequest, CoreClient, CoreError, CrawlerStatus, PackageSnapshot, PropertiesUpdate,
};
use fetchdeck_core::linkgrabber::service::IngestReport;
use fetchdeck_core::storage::{AccountView, AppConfig, StagedLinkRecord};
use fetchdeck_core::updater::UpdateReport;
use futures_util::Stream;
use serde::{Deserialize, Serialize};
use subtle::ConstantTimeEq;
use tokio::sync::broadcast::error::RecvError;

const TOKEN_FILE: &str = "api-token";
const FILENAME_HEADER: &str = "x-filename";

#[derive(Clone)]
struct AppState {
    core: CoreClient,
    token: String,
}

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

#[derive(Deserialize)]
struct LinksRequest {
    text: String,
    #[serde(default)]
    deep: bool,
}

#[derive(Deserialize)]
struct ConfirmRequest {
    #[serde(default)]
    packages: Vec<String>,
    #[serde(default)]
    links: Vec<String>,
}

#[derive(Deserialize)]
struct StagedPropertiesRequest {
    package_name: String,
    #[serde(default)]
    link_id: Option<String>,
    update: PropertiesUpdate,
}

#[derive(Deserialize)]
struct DownloadPropertiesRequest {
    #[serde(default)]
    item_id: Option<String>,
    update: PropertiesUpdate,
}

#[derive(Deserialize)]
struct IdsRequest {
    ids: Vec<String>,
}

#[derive(Deserialize)]
struct PackagesRequest {
    packages: Vec<String>,
}

#[derive(Deserialize)]
struct AddAccountRequest {
    hoster: String,
    username: String,
    password: String,
}

#[derive(Deserialize)]
struct SetAccountEnabledRequest {
    enabled: bool,
}

#[derive(Deserialize)]
struct SolveCaptchaRequest {
    answer: Option<String>,
}

enum ApiError {
    Unauthorized,
    BadRequest(String),
    Core(CoreError),
    Io(io::Error),
}

impl From<CoreError> for ApiError {
    fn from(err: CoreError) -> Self {
        Self::Core(err)
    }
}

impl From<io::Error> for ApiError {
    fn from(err: io::Error) -> Self {
        Self::Io(err)
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, error) = match self {
            Self::Unauthorized => (StatusCode::UNAUTHORIZED, "unauthorized".to_owned()),
            Self::BadRequest(msg) | Self::Core(CoreError::InvalidInput(msg)) => {
                (StatusCode::BAD_REQUEST, msg)
            }
            Self::Core(CoreError::NotFound(msg)) => (StatusCode::NOT_FOUND, msg),
            Self::Core(err) => (StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
            Self::Io(err) => (StatusCode::INTERNAL_SERVER_ERROR, err.to_string()),
        };
        (status, Json(ErrorBody { error })).into_response()
    }
}

struct TempDirGuard(PathBuf);

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

/// Loads `<data_dir>/api-token` if present, or generates and persists a fresh 32-byte hex token.
///
/// The token value is never logged; callers should log only the returned file path.
pub fn load_or_create_token(data_dir: &Path) -> io::Result<(String, PathBuf)> {
    let path = data_dir.join(TOKEN_FILE);
    match std::fs::read_to_string(&path) {
        Ok(raw) => {
            let token = raw.trim();
            if token.is_empty() || !token.bytes().all(|b| b.is_ascii_graphic()) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "api token file is empty or invalid",
                ));
            }
            Ok((token.to_owned(), path))
        }
        Err(err) if err.kind() == io::ErrorKind::NotFound => {
            std::fs::create_dir_all(data_dir)?;
            let mut bytes = [0u8; 32];
            getrandom::fill(&mut bytes).map_err(|e| io::Error::other(e.to_string()))?;
            let token = hex::encode(bytes);
            let mut opts = OpenOptions::new();
            opts.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                opts.mode(0o600);
            }
            // On Windows, rely on the per-user data directory ACL.
            let mut file = opts.open(&path)?;
            file.write_all(token.as_bytes())?;
            file.write_all(b"\n")?;
            Ok((token, path))
        }
        Err(err) => Err(err),
    }
}

/// Keeps only the final file-name component of `raw`, rejecting empty, traversal, or control names.
#[must_use]
pub fn sanitize_container_filename(raw: &str) -> Option<&str> {
    let name = raw.rsplit(['/', '\\']).next()?;
    if name.is_empty()
        || name == "."
        || name == ".."
        || name.contains(':')
        || name.bytes().any(|b| b < 0x20 || b == 0x7f)
    {
        return None;
    }
    Some(name)
}

/// Builds the authenticated `/v1` HTTP JSON + SSE router over `core`.
pub fn router(core: CoreClient, token: String) -> Router {
    let state = AppState { core, token };
    let v1 = Router::new()
        .route("/downloads", get(list_downloads))
        .route("/downloads/start", post(start_all))
        .route("/downloads/pause", post(pause_all))
        .route("/downloads/remove", post(remove_items))
        .route("/downloads/remove-finished", post(remove_finished))
        .route("/downloads/reorder", post(reorder_packages))
        .route("/downloads/reorder-items", post(reorder_items))
        .route("/linkgrabber", get(list_linkgrabber))
        .route("/crawler", get(crawler_status))
        .route("/crawler/cancel", post(cancel_crawl))
        .route("/linkgrabber/confirm", post(confirm_packages))
        .route("/linkgrabber/properties", post(update_staged_properties))
        .route("/linkgrabber/remove", post(remove_staged))
        .route("/linkgrabber/reorder", post(reorder_staged))
        .route("/linkgrabber/reorder-items", post(reorder_staged_items))
        .route("/links", post(add_links))
        .route("/containers", post(add_container))
        .route("/packages/{id}/start", post(start_package))
        .route("/packages/{id}/pause", post(pause_package))
        .route(
            "/packages/{id}/properties",
            post(update_download_properties),
        )
        .route("/packages/{id}", delete(remove_package))
        .route("/config", get(get_config).put(put_config))
        .route("/accounts", get(list_accounts).post(add_account))
        .route("/accounts/hosters", get(list_account_hosters))
        .route("/accounts/{id}", delete(remove_account))
        .route("/accounts/{id}/enabled", post(set_account_enabled))
        .route("/accounts/{id}/recheck", post(recheck_account))
        .route("/captchas", get(list_captchas))
        .route("/captchas/{id}", post(solve_captcha))
        .route("/plugins/update", post(update_plugins))
        .route("/events", get(events));

    Router::new()
        .nest("/v1", v1)
        .layer(middleware::from_fn_with_state(state.clone(), require_auth))
        .with_state(state)
}

/// Binds `addr` and serves the authenticated `/v1` API until the socket closes or is aborted.
pub async fn serve(core: CoreClient, addr: SocketAddr, token: String) -> io::Result<()> {
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, router(core, token)).await
}

async fn require_auth(
    State(state): State<AppState>,
    req: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let authorized = req
        .headers()
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .is_some_and(|provided| bool::from(provided.as_bytes().ct_eq(state.token.as_bytes())));
    if !authorized {
        return Err(ApiError::Unauthorized);
    }
    Ok(next.run(req).await)
}

async fn list_downloads(
    State(state): State<AppState>,
) -> Result<Json<Vec<PackageSnapshot>>, ApiError> {
    Ok(Json(state.core.downloads().await?))
}

async fn list_linkgrabber(
    State(state): State<AppState>,
) -> Result<Json<Vec<StagedLinkRecord>>, ApiError> {
    Ok(Json(state.core.link_grabber().await?))
}

async fn crawler_status(State(state): State<AppState>) -> Result<Json<CrawlerStatus>, ApiError> {
    Ok(Json(state.core.crawler_status().await?))
}

async fn cancel_crawl(State(state): State<AppState>) -> Result<StatusCode, ApiError> {
    state.core.cancel_crawl().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn add_links(
    State(state): State<AppState>,
    Json(body): Json<LinksRequest>,
) -> Result<Json<IngestReport>, ApiError> {
    Ok(Json(
        state
            .core
            .add_links_with_options(&body.text, body.deep)
            .await?,
    ))
}

async fn add_container(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Result<Json<IngestReport>, ApiError> {
    let raw_name = headers
        .get(FILENAME_HEADER)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| ApiError::BadRequest("missing or non-UTF-8 X-Filename header".to_owned()))?;
    let filename = sanitize_container_filename(raw_name)
        .ok_or_else(|| ApiError::BadRequest("invalid X-Filename header".to_owned()))?;

    let mut nonce = [0u8; 16];
    getrandom::fill(&mut nonce).map_err(|e| io::Error::other(e.to_string()))?;
    let dir = std::env::temp_dir().join(format!("fetchdeck-container-{}", hex::encode(nonce)));
    tokio::fs::create_dir(&dir).await?;
    let guard = TempDirGuard(dir);
    let file_path = guard.0.join(filename);
    tokio::fs::write(&file_path, &body).await?;

    // `guard` removes the temp dir on every exit path.
    Ok(Json(state.core.add_container(&file_path).await?))
}

async fn confirm_packages(
    State(state): State<AppState>,
    Json(body): Json<ConfirmRequest>,
) -> Result<Json<Vec<String>>, ApiError> {
    let ids = if body.links.is_empty() {
        state.core.confirm(&body.packages).await?
    } else {
        state.core.confirm_links(&body.links).await?
    };
    Ok(Json(ids))
}

async fn update_staged_properties(
    State(state): State<AppState>,
    Json(body): Json<StagedPropertiesRequest>,
) -> Result<StatusCode, ApiError> {
    state
        .core
        .update_staged_properties(&body.package_name, body.link_id.as_deref(), body.update)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn update_download_properties(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<DownloadPropertiesRequest>,
) -> Result<StatusCode, ApiError> {
    state
        .core
        .update_download_properties(&id, body.item_id.as_deref(), body.update)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn start_all(State(state): State<AppState>) -> Result<StatusCode, ApiError> {
    state.core.start_all().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn pause_all(State(state): State<AppState>) -> StatusCode {
    state.core.pause_all().await;
    StatusCode::NO_CONTENT
}

async fn start_package(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<StatusCode, ApiError> {
    state.core.start(&id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn pause_package(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<StatusCode, ApiError> {
    state.core.pause(&id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_package(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<StatusCode, ApiError> {
    state.core.remove(&id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_items(
    State(state): State<AppState>,
    Json(body): Json<IdsRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.remove_items(&body.ids).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reorder_packages(
    State(state): State<AppState>,
    Json(body): Json<PackagesRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.reorder_packages(&body.packages).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reorder_items(
    State(state): State<AppState>,
    Json(body): Json<IdsRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.reorder_items(&body.ids, false).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reorder_staged_items(
    State(state): State<AppState>,
    Json(body): Json<IdsRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.reorder_items(&body.ids, true).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn reorder_staged(
    State(state): State<AppState>,
    Json(body): Json<PackagesRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.reorder_staged_packages(&body.packages).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_finished(State(state): State<AppState>) -> Result<StatusCode, ApiError> {
    state.core.remove_finished().await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_staged(
    State(state): State<AppState>,
    Json(body): Json<IdsRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.remove_staged(&body.ids).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn get_config(State(state): State<AppState>) -> Json<AppConfig> {
    Json(state.core.config().await)
}

async fn put_config(
    State(state): State<AppState>,
    Json(mut incoming): Json<AppConfig>,
) -> Result<StatusCode, ApiError> {
    incoming.api_bind = state.core.config().await.api_bind;
    state.core.update_config(incoming).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn list_accounts(State(state): State<AppState>) -> Result<Json<Vec<AccountView>>, ApiError> {
    Ok(Json(state.core.accounts().await?))
}

async fn list_account_hosters(
    State(state): State<AppState>,
) -> Result<Json<Vec<String>>, ApiError> {
    Ok(Json(state.core.account_hosters().await?))
}

async fn add_account(
    State(state): State<AppState>,
    Json(body): Json<AddAccountRequest>,
) -> Result<Json<AccountView>, ApiError> {
    let view = state
        .core
        .add_account(&body.hoster, &body.username, &body.password)
        .await?;
    Ok(Json(view))
}

async fn remove_account(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<StatusCode, ApiError> {
    state.core.remove_account(&id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn set_account_enabled(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<SetAccountEnabledRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.set_account_enabled(&id, body.enabled).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn recheck_account(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
) -> Result<Json<AccountView>, ApiError> {
    Ok(Json(state.core.recheck_account(&id).await?))
}

async fn update_plugins(State(state): State<AppState>) -> Result<Json<UpdateReport>, ApiError> {
    Ok(Json(state.core.update_plugins().await?))
}

async fn list_captchas(
    State(state): State<AppState>,
) -> Result<Json<Vec<CaptchaRequest>>, ApiError> {
    Ok(Json(state.core.captchas().await?))
}

async fn solve_captcha(
    State(state): State<AppState>,
    AxumPath(id): AxumPath<String>,
    Json(body): Json<SolveCaptchaRequest>,
) -> Result<StatusCode, ApiError> {
    state.core.solve_captcha(&id, body.answer).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn events(
    State(state): State<AppState>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = state.core.subscribe();
    let stream = futures_util::stream::unfold(rx, |mut rx| async move {
        loop {
            match rx.recv().await {
                Ok(event) => match Event::default().json_data(&event) {
                    Ok(ev) => return Some((Ok(ev), rx)),
                    Err(err) => tracing::warn!(%err, "failed to serialize SSE event"),
                },
                Err(RecvError::Lagged(_)) => {
                    return Some((Ok(Event::default().event("lagged").data("")), rx));
                }
                Err(RecvError::Closed) => return None,
            }
        }
    });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

#[cfg(test)]
mod tests {
    use super::sanitize_container_filename;

    #[test]
    fn sanitize_strips_paths_and_rejects_bad_names() {
        assert_eq!(sanitize_container_filename("test.rsdf"), Some("test.rsdf"));
        assert_eq!(
            sanitize_container_filename("../../evil.rsdf"),
            Some("evil.rsdf")
        );
        assert_eq!(
            sanitize_container_filename(r"C:\Users\me\..\..\evil.ccf"),
            Some("evil.ccf")
        );
        assert_eq!(
            sanitize_container_filename("/abs/path/a.dlc"),
            Some("a.dlc")
        );
        assert_eq!(sanitize_container_filename(""), None);
        assert_eq!(sanitize_container_filename("."), None);
        assert_eq!(sanitize_container_filename(".."), None);
        assert_eq!(sanitize_container_filename("dir/"), None);
        assert_eq!(sanitize_container_filename("bad\0name.rsdf"), None);
        assert_eq!(sanitize_container_filename("C:evil.rsdf"), None);
    }
}
