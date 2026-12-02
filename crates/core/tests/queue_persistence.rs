use std::fs;

use fetchdeck_core::checksum::{ChecksumKind, ChecksumSpec};
use fetchdeck_core::engine::byte_map::ByteRangeMap;
use fetchdeck_core::linkgrabber::GrabbedLink;
use fetchdeck_core::storage::{
    AppConfig, CollisionPolicy, DownloadItemRecord, DownloadPackageRecord, DownloadStatus,
    QueueStore, StagedLinkRecord,
};

#[tokio::test]
async fn in_memory_package_item_and_checksum_roundtrip() {
    let store = QueueStore::open_in_memory()
        .await
        .expect("open in-memory turso db");

    let pkg = DownloadPackageRecord {
        id: "pkg-1".to_owned(),
        name: "Alpha Release".to_owned(),
        download_folder: "/downloads/Alpha Release".to_owned(),
        comment: Some("test pkg".to_owned()),
        created_at: 1_700_000_000,
        sort_order: 1,
        passwords: Vec::new(),
    };
    store.upsert_package(&pkg).await.expect("upsert package");
    assert_eq!(
        store.list_packages().await.expect("list packages"),
        vec![pkg]
    );

    let sha256 = ChecksumSpec::new(
        "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
        ChecksumKind::Sha256,
        true,
        false,
    )
    .expect("sha256");

    let mut map = ByteRangeMap::with_final_size(10_000);
    map.mark(0, 2_500).expect("mark 0..2500");
    map.mark(5_000, 1_000).expect("mark 5000..6000");

    let item = DownloadItemRecord {
        id: "item-1".to_owned(),
        package_id: "pkg-1".to_owned(),
        url: "https://cdn.example.org/alpha.part01.rar".to_owned(),
        host: "cdn.example.org".to_owned(),
        filename: "alpha.part01.rar".to_owned(),
        download_folder: Some("/custom/alpha".to_owned()),
        final_size: Some(10_000),
        status: DownloadStatus::Queued,
        priority: 2,
        enabled: true,
        auto_extract: Some(true),
        checksum_spec: Some(sha256),
        byte_map: Some(map.snapshot()),
        retries: 0,
        last_error: None,
        created_at: 1_700_000_001,
        updated_at: 1_700_000_001,
    };
    store.upsert_item(&item).await.expect("upsert item");

    let fetched = store
        .get_item("item-1")
        .await
        .expect("get item")
        .expect("item exists");
    assert_eq!(fetched, item);

    store
        .update_item_status(
            "item-1",
            DownloadStatus::Failed,
            Some("timeout"),
            1_700_000_010,
        )
        .await
        .expect("update status");
    let updated = store
        .get_item("item-1")
        .await
        .expect("get updated")
        .expect("exists");
    assert_eq!(updated.status, DownloadStatus::Failed);
    assert_eq!(updated.last_error.as_deref(), Some("timeout"));
}

#[tokio::test]
async fn disk_persistence_reopen_resumes_byte_range_snapshot() {
    let db_path =
        std::env::temp_dir().join(format!("fetchdeck_turso_resume_{}.db", std::process::id()));
    let _ = fs::remove_file(&db_path);
    let _ = fs::remove_file(format!("{}-wal", db_path.display()));
    let _ = fs::remove_file(format!("{}-shm", db_path.display()));

    let mut expected_map = ByteRangeMap::with_final_size(1_048_576);
    expected_map.mark(0, 262_144).expect("chunk 0");
    expected_map.mark(524_288, 131_072).expect("chunk 1");

    {
        let store = QueueStore::open_local(&db_path)
            .await
            .expect("open local db");
        store
            .upsert_package(&DownloadPackageRecord {
                id: "pkg-disk".to_owned(),
                name: "Resume Test".to_owned(),
                download_folder: "/downloads".to_owned(),
                comment: None,
                created_at: 100,
                sort_order: 0,
                passwords: Vec::new(),
            })
            .await
            .expect("upsert pkg");
        store
            .upsert_item(&DownloadItemRecord {
                id: "item-disk".to_owned(),
                package_id: "pkg-disk".to_owned(),
                url: "https://example.org/large.bin".to_owned(),
                host: "example.org".to_owned(),
                filename: "large.bin".to_owned(),
                download_folder: None,
                final_size: Some(1_048_576),
                status: DownloadStatus::Paused,
                priority: 0,
                enabled: true,
                auto_extract: None,
                checksum_spec: None,
                byte_map: None,
                retries: 1,
                last_error: None,
                created_at: 101,
                updated_at: 101,
            })
            .await
            .expect("upsert item");
        store
            .save_byte_map("item-disk", &expected_map.snapshot(), 200)
            .await
            .expect("save byte map");
    }

    {
        let reopened = QueueStore::open_local(&db_path)
            .await
            .expect("reopen local db");
        let snap = reopened
            .load_byte_map("item-disk")
            .await
            .expect("load byte map")
            .expect("snapshot exists");
        let restored = ByteRangeMap::from_snapshot(&snap).expect("restore map");
        assert_eq!(restored, expected_map);

        let item = reopened
            .get_item("item-disk")
            .await
            .expect("get item")
            .expect("exists");
        assert_eq!(item.status, DownloadStatus::Paused);
        assert_eq!(item.updated_at, 200);
    }

    let _ = fs::remove_file(&db_path);
    let _ = fs::remove_file(format!("{}-wal", db_path.display()));
    let _ = fs::remove_file(format!("{}-shm", db_path.display()));
}

#[tokio::test]
async fn delete_package_cascades_items() {
    let store = QueueStore::open_in_memory().await.expect("open db");
    store
        .upsert_package(&DownloadPackageRecord {
            id: "pkg-del".to_owned(),
            name: "To Delete".to_owned(),
            download_folder: "/tmp".to_owned(),
            comment: None,
            created_at: 1,
            sort_order: 0,
            passwords: Vec::new(),
        })
        .await
        .expect("pkg");
    store
        .upsert_item(&DownloadItemRecord {
            id: "item-del".to_owned(),
            package_id: "pkg-del".to_owned(),
            url: "https://example.org/a.zip".to_owned(),
            host: "example.org".to_owned(),
            filename: "a.zip".to_owned(),
            download_folder: None,
            final_size: None,
            status: DownloadStatus::Queued,
            priority: 0,
            enabled: true,
            auto_extract: None,
            checksum_spec: None,
            byte_map: None,
            retries: 0,
            last_error: None,
            created_at: 2,
            updated_at: 2,
        })
        .await
        .expect("item");

    assert_eq!(
        store
            .list_items_by_package("pkg-del")
            .await
            .expect("list")
            .len(),
        1
    );
    store.delete_package("pkg-del").await.expect("cascade del");
    assert_eq!(store.list_packages().await.expect("pkgs"), Vec::new());
    assert_eq!(store.get_item("item-del").await.expect("item"), None);
}

#[tokio::test]
async fn staged_links_and_app_config_defaults_roundtrip() {
    let store = QueueStore::open_in_memory().await.expect("open db");

    let defaults = store.load_config().await.expect("load default config");
    assert_eq!(defaults.collision_policy, CollisionPolicy::AutoRename);
    assert!(defaults.clipboard_monitor_enabled);
    assert!(defaults.extraction.auto_extract_enabled);
    assert!(defaults.extraction.smart_subfolder);
    assert!(!defaults.extraction.delete_archives_after_extract);

    let mut custom = defaults;
    custom.speed_limit_bytes_per_sec = Some(5 * 1024 * 1024);
    custom.max_chunks_per_download = 8;
    custom.dlc_key_service_url = Some("https://dlc.example.org/service".to_owned());
    store.save_config(&custom, 500).await.expect("save config");
    assert_eq!(store.load_config().await.expect("reload config"), custom);

    let staged = StagedLinkRecord {
        id: "stage-1".to_owned(),
        package_name: "Movies".to_owned(),
        download_folder: "/downloads/Movies".to_owned(),
        link: GrabbedLink::new(
            "https://example.org/clip.mkv".to_owned(),
            "example.org".to_owned(),
            "clip.mkv".to_owned(),
        ),
        created_at: 10,
    };
    store
        .upsert_staged_link(&staged)
        .await
        .expect("upsert staged");
    assert_eq!(
        store.list_staged_links().await.expect("list staged"),
        vec![staged]
    );
    store.clear_staged_links().await.expect("clear staged");
    assert_eq!(
        store.list_staged_links().await.expect("list empty"),
        Vec::new()
    );
}

#[test]
fn old_config_without_hidden_columns_hides_priority() {
    let mut json = serde_json::to_value(AppConfig::default()).expect("serialize config");
    let map = json.as_object_mut().expect("config object");
    map.remove("hidden_download_columns");
    map.remove("hidden_grabber_columns");
    map.remove("expanded_download_packages");
    map.remove("expanded_grabber_packages");
    map.remove("clicknload_enabled");
    map.remove("folder_watch_enabled");
    map.remove("folder_watch_dir");
    map.remove("hoster_rules");
    map.remove("schedule");
    map.remove("keep_awake_while_downloading");
    map.remove("proxies");
    let config: AppConfig = serde_json::from_value(json).expect("old config loads");
    assert_eq!(config.hidden_download_columns, ["Priority"]);
    assert_eq!(config.hidden_grabber_columns, ["Priority"]);
    assert_eq!(config.expanded_download_packages, Vec::<String>::new());
    assert_eq!(config.expanded_grabber_packages, Vec::<String>::new());
    assert!(config.clicknload_enabled);
    assert!(!config.folder_watch_enabled);
    assert_eq!(config.folder_watch_dir, None);
    assert!(config.hoster_rules.is_empty(), "old config has no rules");
    assert!(config.schedule.is_empty(), "old config has no schedule");
    assert!(
        config.keep_awake_while_downloading,
        "keep-awake is on for an old config"
    );
    assert!(config.proxies.is_empty(), "old config has no proxies");
}

#[tokio::test]
async fn staged_package_order_persists_and_new_links_place_sensibly() {
    let store = QueueStore::open_in_memory().await.expect("open db");
    let stage = |id: &str, pkg: &str, at: i64| StagedLinkRecord {
        id: id.to_owned(),
        package_name: pkg.to_owned(),
        download_folder: "/dl".to_owned(),
        link: GrabbedLink::new(
            format!("https://example.org/{id}"),
            "example.org".to_owned(),
            id.to_owned(),
        ),
        created_at: at,
    };
    let names =
        |links: Vec<StagedLinkRecord>| -> Vec<String> { links.into_iter().map(|r| r.id).collect() };
    for record in [
        stage("a1", "A", 1),
        stage("b1", "B", 2),
        stage("c1", "C", 3),
    ] {
        store.upsert_staged_link(&record).await.expect("upsert");
    }
    store
        .reorder_staged_packages(&["C".to_owned(), "A".to_owned()])
        .await
        .expect("reorder");
    store
        .upsert_staged_link(&stage("a2", "A", 4))
        .await
        .expect("a2");
    store
        .upsert_staged_link(&stage("d1", "D", 5))
        .await
        .expect("d1");
    store
        .upsert_staged_link(&stage("c1", "C", 3))
        .await
        .expect("c1 again");
    assert_eq!(
        names(store.list_staged_links().await.expect("list")),
        ["c1", "a1", "a2", "b1", "d1"]
    );
}

#[tokio::test]
async fn file_order_persists_and_survives_resave() {
    let store = QueueStore::open_in_memory().await.expect("open db");
    let item = |id: &str, at: i64| DownloadItemRecord {
        id: id.to_owned(),
        package_id: "pkg".to_owned(),
        url: format!("https://example.org/{id}"),
        host: "example.org".to_owned(),
        filename: id.to_owned(),
        download_folder: None,
        final_size: None,
        status: DownloadStatus::Queued,
        priority: 0,
        enabled: true,
        auto_extract: None,
        checksum_spec: None,
        byte_map: None,
        retries: 0,
        last_error: None,
        created_at: at,
        updated_at: at,
    };
    for record in [item("i1", 1), item("i2", 2), item("i3", 3)] {
        store.upsert_item(&record).await.expect("upsert");
    }
    store
        .reorder_items(&["i3".to_owned(), "i1".to_owned(), "i2".to_owned()])
        .await
        .expect("reorder");
    store
        .upsert_item(&item("i3", 3))
        .await
        .expect("resave keeps order");
    store
        .upsert_item(&item("i4", 4))
        .await
        .expect("new file goes last");
    let ids: Vec<String> = store
        .list_items_by_package("pkg")
        .await
        .expect("list")
        .into_iter()
        .map(|r| r.id)
        .collect();
    assert_eq!(ids, ["i3", "i1", "i2", "i4"]);

    let stage = |id: &str, at: i64| StagedLinkRecord {
        id: id.to_owned(),
        package_name: "P".to_owned(),
        download_folder: "/dl".to_owned(),
        link: GrabbedLink::new(
            format!("https://example.org/{id}"),
            "example.org".to_owned(),
            id.to_owned(),
        ),
        created_at: at,
    };
    for record in [stage("s1", 1), stage("s2", 2)] {
        store.upsert_staged_link(&record).await.expect("stage");
    }
    store
        .reorder_staged_links(&["s2".to_owned(), "s1".to_owned()])
        .await
        .expect("reorder staged");
    store
        .upsert_staged_link(&stage("s2", 2))
        .await
        .expect("resave");
    store
        .upsert_staged_link(&stage("s3", 3))
        .await
        .expect("new");
    let staged: Vec<String> = store
        .list_staged_links()
        .await
        .expect("list staged")
        .into_iter()
        .map(|r| r.id)
        .collect();
    assert_eq!(staged, ["s2", "s1", "s3"]);
}
