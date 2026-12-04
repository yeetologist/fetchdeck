use std::collections::HashSet;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use axum::Router;
use axum::routing::get;
use fetchdeck_core::client::{CoreClient, CoreEvent};
use fetchdeck_core::linkgrabber::service::IngestReport;
use fetchdeck_core::storage::{AppConfig, DownloadStatus, QueueStore};
use fetchdeck_server::{load_or_create_token, router};
use futures_util::StreamExt;
use reqwest::{Client, Method, StatusCode};
use serde::Deserialize;

const TEST_TOKEN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";

async fn spawn_server(core: CoreClient, token: &str) -> (String, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind api listener");
    let addr = listener.local_addr().expect("local addr");
    let app = router(core, token.to_owned());
    let handle = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    (format!("http://{addr}"), handle)
}

async fn make_core() -> CoreClient {
    let store = QueueStore::open_in_memory().await.expect("in-memory store");
    CoreClient::new(store, None).await.expect("core client")
}

fn temp_dir(tag: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!(
        "fetchdeck_server_test_{tag}_{}_{nanos}",
        std::process::id()
    ));
    std::fs::create_dir_all(&dir).expect("create temp dir");
    dir
}

#[tokio::test]
async fn every_route_rejects_missing_and_wrong_tokens() {
    let core = make_core().await;
    let (base, server) = spawn_server(core, TEST_TOKEN).await;
    let client = Client::new();

    let routes: &[(Method, &str)] = &[
        (Method::GET, "/v1/downloads"),
        (Method::GET, "/v1/linkgrabber"),
        (Method::POST, "/v1/links"),
        (Method::POST, "/v1/containers"),
        (Method::POST, "/v1/linkgrabber/confirm"),
        (Method::POST, "/v1/downloads/start"),
        (Method::POST, "/v1/downloads/pause"),
        (Method::POST, "/v1/packages/pkg-1/start"),
        (Method::POST, "/v1/packages/pkg-1/pause"),
        (Method::DELETE, "/v1/packages/pkg-1"),
        (Method::GET, "/v1/config"),
        (Method::PUT, "/v1/config"),
        (Method::GET, "/v1/accounts"),
        (Method::GET, "/v1/accounts/hosters"),
        (Method::POST, "/v1/accounts"),
        (Method::DELETE, "/v1/accounts/acct-1"),
        (Method::POST, "/v1/accounts/acct-1/enabled"),
        (Method::POST, "/v1/accounts/acct-1/recheck"),
        (Method::GET, "/v1/captchas"),
        (Method::POST, "/v1/captchas/cap-1"),
        (Method::GET, "/v1/events"),
    ];

    for (method, path) in routes {
        let url = format!("{base}{path}");
        for auth in [None, Some("Bearer wrong-token")] {
            let mut req = client.request(method.clone(), &url);
            if let Some(header) = auth {
                req = req.header("Authorization", header);
            }
            let resp = req.send().await.expect("send request");
            assert_eq!(
                resp.status(),
                StatusCode::UNAUTHORIZED,
                "expected 401 for {method} {path} (auth={auth:?})"
            );
            let body: serde_json::Value =
                serde_json::from_slice(&resp.bytes().await.expect("read body"))
                    .expect("json error body");
            assert_eq!(body["error"], "unauthorized");
        }
    }

    server.abort();
}

#[test]
fn load_or_create_token_creates_reuses_and_sets_unix_mode() {
    let dir = temp_dir("token");
    let (first, path) = load_or_create_token(&dir).expect("create token");
    assert_eq!(first.len(), 64);
    assert!(first.bytes().all(|b| b.is_ascii_hexdigit()));
    assert_eq!(path, dir.join("api-token"));

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::metadata(&path)
            .expect("metadata")
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(mode, 0o600);
    }

    let (second, path2) = load_or_create_token(&dir).expect("reload token");
    assert_eq!(first, second);
    assert_eq!(path, path2);

    std::fs::write(&path, "   \n").expect("write empty token");
    assert!(load_or_create_token(&dir).is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn put_config_preserves_api_bind_and_applies_other_fields() {
    let core = make_core().await;
    let initial_bind: SocketAddr = "127.0.0.1:7313".parse().expect("addr");
    let mut cfg = core.config().await;
    cfg.api_bind = Some(initial_bind);
    core.update_config(cfg).await.expect("seed config");

    let (base, server) = spawn_server(core.clone(), TEST_TOKEN).await;
    let client = Client::new();
    let auth = format!("Bearer {TEST_TOKEN}");

    let get_resp = client
        .get(format!("{base}/v1/config"))
        .header("Authorization", &auth)
        .send()
        .await
        .expect("get config");
    assert_eq!(get_resp.status(), StatusCode::OK);
    let mut updated: AppConfig =
        serde_json::from_slice(&get_resp.bytes().await.expect("body")).expect("parse config");
    assert_eq!(updated.api_bind, Some(initial_bind));

    updated.api_bind = Some("0.0.0.0:9999".parse().expect("addr"));
    updated.max_concurrent_downloads = 7;

    let put_resp = client
        .put(format!("{base}/v1/config"))
        .header("Authorization", &auth)
        .header("Content-Type", "application/json")
        .body(serde_json::to_vec(&updated).expect("encode config"))
        .send()
        .await
        .expect("put config");
    assert_eq!(put_resp.status(), StatusCode::NO_CONTENT);

    let after = core.config().await;
    assert_eq!(after.api_bind, Some(initial_bind));
    assert_eq!(after.max_concurrent_downloads, 7);

    server.abort();
}

async fn delete_package_with_files(client: &Client, base: &str, auth: &str, id: &str, file: &Path) {
    let resp = client
        .delete(format!("{base}/v1/packages/{id}?files=true"))
        .header("Authorization", auth)
        .send()
        .await
        .expect("remove with files");
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);
    assert!(!file.exists(), "file deleted from disk");
}

#[tokio::test]
async fn end_to_end_download_and_sse_completed_event() {
    let payload: Vec<u8> = (0..16_384)
        .map(|i| u8::try_from(i % 251).unwrap_or(0))
        .collect();
    let payload_for_route = payload.clone();
    let file_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind file server");
    let file_addr = file_listener.local_addr().expect("file addr");
    let file_app = Router::new().route(
        "/sample.bin",
        get(move || {
            let body = payload_for_route.clone();
            async move { body }
        }),
    );
    let file_server = tokio::spawn(async move {
        let _ = axum::serve(file_listener, file_app).await;
    });

    let dl_dir = temp_dir("e2e_dl");
    let core = make_core().await;
    let mut cfg = core.config().await;
    cfg.default_download_dir = dl_dir.display().to_string();
    core.update_config(cfg).await.expect("set download dir");

    let (base, api_server) = spawn_server(core, TEST_TOKEN).await;
    let client = Client::new();
    let auth = format!("Bearer {TEST_TOKEN}");

    let sse_resp = client
        .get(format!("{base}/v1/events"))
        .header("Authorization", &auth)
        .send()
        .await
        .expect("open sse");
    assert_eq!(sse_resp.status(), StatusCode::OK);
    let mut sse_stream = sse_resp.bytes_stream();

    let file_url = format!("http://{file_addr}/sample.bin");
    let links_resp = client
        .post(format!("{base}/v1/links"))
        .header("Authorization", &auth)
        .header("Content-Type", "application/json")
        .body(serde_json::to_vec(&serde_json::json!({ "text": file_url })).expect("json"))
        .send()
        .await
        .expect("post links");
    assert_eq!(links_resp.status(), StatusCode::OK);
    let report: IngestReport =
        serde_json::from_slice(&links_resp.bytes().await.expect("body")).expect("ingest report");
    assert_ne!(report.packages.len(), 0);
    let package_names: Vec<String> = report.packages.into_iter().map(|p| p.name).collect();

    let confirm_resp = client
        .post(format!("{base}/v1/linkgrabber/confirm"))
        .header("Authorization", &auth)
        .header("Content-Type", "application/json")
        .body(serde_json::to_vec(&serde_json::json!({ "packages": package_names })).expect("json"))
        .send()
        .await
        .expect("confirm");
    assert_eq!(confirm_resp.status(), StatusCode::OK);
    let ids: Vec<String> =
        serde_json::from_slice(&confirm_resp.bytes().await.expect("body")).expect("ids");
    assert_eq!(ids.len(), 1);

    let start_resp = client
        .post(format!("{base}/v1/downloads/start"))
        .header("Authorization", &auth)
        .send()
        .await
        .expect("start");
    assert_eq!(start_resp.status(), StatusCode::NO_CONTENT);

    let completed = tokio::time::timeout(Duration::from_secs(15), async {
        let mut buf = String::new();
        while let Some(chunk) = sse_stream.next().await {
            let bytes = chunk.expect("sse chunk");
            buf.push_str(&String::from_utf8_lossy(&bytes));
            while let Some(pos) = buf.find('\n') {
                let line = buf[..pos].trim_end_matches('\r').to_owned();
                buf.drain(..=pos);
                if let Some(data) = line.strip_prefix("data:") {
                    let trimmed = data.trim();
                    if let Ok(CoreEvent::ItemState {
                        status: DownloadStatus::Completed,
                        ..
                    }) = serde_json::from_str::<CoreEvent>(trimmed)
                    {
                        return true;
                    }
                }
            }
        }
        false
    })
    .await
    .expect("timed out waiting for Completed SSE event");
    assert!(completed, "did not observe Completed ItemState event");

    let landed = std::fs::read(dl_dir.join("sample.bin")).expect("read downloaded file");
    assert_eq!(landed, payload);
    delete_package_with_files(&client, &base, &auth, &ids[0], &dl_dir.join("sample.bin")).await;

    api_server.abort();
    file_server.abort();
    let _ = std::fs::remove_dir_all(&dl_dir);
}

#[derive(Deserialize)]
struct ContainerFixture {
    rsdf_hex: String,
}

fn container_temp_dirs() -> HashSet<PathBuf> {
    std::fs::read_dir(std::env::temp_dir())
        .into_iter()
        .flatten()
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("fetchdeck-container-"))
        })
        .collect()
}

#[tokio::test]
async fn container_upload_stages_links_and_cleans_temp_dir() {
    let fixture: ContainerFixture = serde_json::from_str(include_str!(
        "../../core/tests/fixtures/container_vectors.json"
    ))
    .expect("valid fixture");

    let core = make_core().await;
    let (base, server) = spawn_server(core, TEST_TOKEN).await;
    let client = Client::new();
    let auth = format!("Bearer {TEST_TOKEN}");

    let missing_header = client
        .post(format!("{base}/v1/containers"))
        .header("Authorization", &auth)
        .body(fixture.rsdf_hex.clone())
        .send()
        .await
        .expect("send without filename");
    assert_eq!(missing_header.status(), StatusCode::BAD_REQUEST);

    let before_dirs = container_temp_dirs();
    let resp = client
        .post(format!("{base}/v1/containers"))
        .header("Authorization", &auth)
        .header("X-Filename", "../../evil.rsdf")
        .body(fixture.rsdf_hex)
        .send()
        .await
        .expect("upload container");
    assert_eq!(resp.status(), StatusCode::OK);
    let report: IngestReport =
        serde_json::from_slice(&resp.bytes().await.expect("body")).expect("ingest report");
    assert_ne!(report.packages.len(), 0);

    let after_dirs = container_temp_dirs();
    let leaked: Vec<_> = after_dirs.difference(&before_dirs).collect();
    assert!(leaked.is_empty(), "container temp dir leaked: {leaked:?}");

    server.abort();
}

async fn body_text(resp: reqwest::Response, expected: StatusCode) -> String {
    assert_eq!(resp.status(), expected);
    String::from_utf8(resp.bytes().await.expect("bytes").to_vec()).expect("utf8 body")
}

async fn make_plugin_core() -> CoreClient {
    use std::path::Path;
    use std::sync::Arc;

    use fetchdeck_plugin_rt::{HostConfig, QuickJsHost};

    let fixtures = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures");
    let host = Arc::new(
        QuickJsHost::new(
            fixtures,
            HostConfig {
                allow_private_network: true,
                ..HostConfig::default()
            },
        )
        .await,
    );
    let store = QueueStore::open_in_memory().await.expect("store");
    CoreClient::new(store, Some(host)).await.expect("core")
}

#[tokio::test]
async fn account_routes_and_sse_never_leak_password() {
    use fetchdeck_core::storage::{AccountStatus, AccountView};

    let (base, server) = spawn_server(make_plugin_core().await, TEST_TOKEN).await;
    let client = Client::new();
    let auth = format!("Bearer {TEST_TOKEN}");
    let secret = "SUPER_UNIQUE_API_SECRET_PW_987654321";

    let sse_resp = client
        .get(format!("{base}/v1/events"))
        .header("Authorization", &auth)
        .send()
        .await
        .expect("open sse");
    assert_eq!(sse_resp.status(), StatusCode::OK);
    let mut sse_stream = sse_resp.bytes_stream();

    let hosters_body = body_text(
        client
            .get(format!("{base}/v1/accounts/hosters"))
            .header("Authorization", &auth)
            .send()
            .await
            .expect("get hosters"),
        StatusCode::OK,
    )
    .await;
    let hosters: Vec<String> = serde_json::from_str(&hosters_body).expect("hosters");
    assert!(hosters.contains(&"test.account-hoster".to_owned()));
    assert!(!hosters.contains(&"test.hoster".to_owned()));

    let add_payload = serde_json::to_vec(&serde_json::json!({
        "hoster": "test.account-hoster",
        "username": "good",
        "password": secret,
    }))
    .expect("json");
    let add_resp = client
        .post(format!("{base}/v1/accounts"))
        .header("Authorization", &auth)
        .header("Content-Type", "application/json")
        .body(add_payload)
        .send()
        .await
        .expect("add account");
    let add_body = body_text(add_resp, StatusCode::OK).await;
    assert!(!add_body.contains(secret), "password leaked in POST");
    let added: AccountView = serde_json::from_str(&add_body).expect("parse account");
    assert_eq!(added.status, AccountStatus::Valid);

    let list_resp = client
        .get(format!("{base}/v1/accounts"))
        .header("Authorization", &auth)
        .send()
        .await
        .expect("list accounts");
    let list_body = body_text(list_resp, StatusCode::OK).await;
    assert!(!list_body.contains(secret), "password leaked in GET");

    let en_resp = client
        .post(format!("{base}/v1/accounts/{}/enabled", added.id))
        .header("Authorization", &auth)
        .header("Content-Type", "application/json")
        .body(serde_json::to_vec(&serde_json::json!({ "enabled": false })).expect("json"))
        .send()
        .await
        .expect("set enabled");
    assert_eq!(en_resp.status(), StatusCode::NO_CONTENT);

    let recheck_resp = client
        .post(format!("{base}/v1/accounts/{}/recheck", added.id))
        .header("Authorization", &auth)
        .send()
        .await
        .expect("recheck");
    let recheck_body = body_text(recheck_resp, StatusCode::OK).await;
    assert!(!recheck_body.contains(secret), "password leaked in recheck");

    let del_resp = client
        .delete(format!("{base}/v1/accounts/{}", added.id))
        .header("Authorization", &auth)
        .send()
        .await
        .expect("delete");
    assert_eq!(del_resp.status(), StatusCode::NO_CONTENT);

    let mut captured_sse = String::new();
    let mut accounts_changed = 0usize;
    let _ = tokio::time::timeout(Duration::from_secs(3), async {
        while let Some(chunk) = sse_stream.next().await {
            let text = String::from_utf8_lossy(&chunk.expect("sse chunk")).into_owned();
            captured_sse.push_str(&text);
            accounts_changed += text.matches("\"AccountsChanged\"").count();
            if accounts_changed >= 4 {
                break;
            }
        }
    })
    .await;
    assert!(accounts_changed >= 1, "expected AccountsChanged SSE event");
    assert!(!captured_sse.contains(secret), "password leaked in SSE");

    server.abort();
}

#[tokio::test]
async fn post_links_with_deep_flag_extracts_embedded_page_links() {
    let page_app = Router::new()
        .route(
            "/index",
            get(|| async {
                (
                    [("content-type", "text/html; charset=utf-8")],
                    "<html><head><title>Deep API Pack</title></head>\
                     <body><a href=\"/files/one.zip\">One</a></body></html>",
                )
            }),
        )
        .route("/files/one.zip", get(|| async { "ZIPDATA" }));
    let page_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind page server");
    let page_addr = page_listener.local_addr().expect("page addr");
    let page_server = tokio::spawn(async move {
        let _ = axum::serve(page_listener, page_app).await;
    });

    let core = make_core().await;
    let (base, api_server) = spawn_server(core, TEST_TOKEN).await;
    let client = Client::new();

    let resp = client
        .post(format!("{base}/v1/links"))
        .header("Authorization", format!("Bearer {TEST_TOKEN}"))
        .header("Content-Type", "application/json")
        .body(
            serde_json::to_vec(&serde_json::json!({
                "text": format!("http://{page_addr}/index"),
                "deep": true
            }))
            .expect("json"),
        )
        .send()
        .await
        .expect("post /v1/links");
    assert_eq!(resp.status(), StatusCode::OK);
    let report: IngestReport =
        serde_json::from_slice(&resp.bytes().await.expect("bytes")).expect("ingest report");

    api_server.abort();
    page_server.abort();

    assert_eq!(report.packages.len(), 1);
    assert_eq!(report.packages[0].name, "Various Files");
    assert_eq!(report.packages[0].links.len(), 1);
    assert_eq!(
        report.packages[0].links[0].url,
        format!("http://{page_addr}/files/one.zip")
    );
}

#[tokio::test]
async fn crawler_status_and_cancel_endpoints() {
    let core = make_core().await;
    let (base, server) = spawn_server(core, TEST_TOKEN).await;
    let client = Client::new();

    let resp = client
        .get(format!("{base}/v1/crawler"))
        .header("Authorization", format!("Bearer {TEST_TOKEN}"))
        .send()
        .await
        .expect("get /v1/crawler");
    assert_eq!(resp.status(), StatusCode::OK);
    let status: fetchdeck_core::client::CrawlerStatus =
        serde_json::from_slice(&resp.bytes().await.expect("bytes")).expect("crawler status");
    assert!(!status.is_busy());

    let resp = client
        .post(format!("{base}/v1/crawler/cancel"))
        .header("Authorization", format!("Bearer {TEST_TOKEN}"))
        .send()
        .await
        .expect("post /v1/crawler/cancel");
    assert_eq!(resp.status(), StatusCode::NO_CONTENT);

    server.abort();
}
