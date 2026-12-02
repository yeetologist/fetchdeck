use fetchdeck_core::linkgrabber::GrabbedLink;
use fetchdeck_core::linkgrabber::extract::extract_urls;
use fetchdeck_core::linkgrabber::filter::{
    FilesizeFilter, FiletypeFilter, FiletypeMatchType, FilterContext, FilterDecision, FilterRule,
    LinkFilterEngine, RegexFilter, RegexMatchType, SizeMatchType,
};
use fetchdeck_core::linkgrabber::naming::{
    FileType, FilenameNormalizer, ParsedFilename, classify_extension,
};
use fetchdeck_core::linkgrabber::rules::{
    PackageRule, PackageRuleEngine, RuleEvalContext, expand_variables, group_into_packages,
};

#[test]
fn parsed_filename_and_extension_classification() {
    let single = ParsedFilename::parse("archive.ZIP");
    assert_eq!(single.stem(), "archive");
    assert_eq!(single.extension(), Some(".ZIP"));
    assert_eq!(single.extension_advanced(), Some(".ZIP"));
    assert_eq!(single.file_type(), FileType::Archive);
    assert!(!single.is_multipart_archive());

    let no_ext = ParsedFilename::parse("README");
    assert_eq!(no_ext.stem(), "README");
    assert_eq!(no_ext.extension(), None);
    assert_eq!(no_ext.file_type(), FileType::Unknown);

    let rar_part = ParsedFilename::parse("My.Release.2026.part01.rar");
    assert!(rar_part.is_multipart_archive());
    assert_eq!(rar_part.extension(), Some(".rar"));
    assert_eq!(rar_part.extension_advanced(), Some(".part01.rar"));
    assert_eq!(rar_part.stem_advanced(), "My.Release.2026");

    let sevenz_part = ParsedFilename::parse("backup.7z.001");
    assert!(sevenz_part.is_multipart_archive());
    assert_eq!(sevenz_part.extension_advanced(), Some(".7z.001"));
    assert_eq!(sevenz_part.stem_advanced(), "backup");

    assert_eq!(classify_extension(".r00"), FileType::Archive);
    assert_eq!(classify_extension("vol01+02.par2"), FileType::Hash);
    assert_eq!(classify_extension(".mkv"), FileType::Video);
    assert_eq!(classify_extension(".flac"), FileType::Audio);
    assert_eq!(classify_extension(".srt"), FileType::Subtitle);
}

#[test]
fn filename_normalizer_derives_and_cleans_package_names() {
    assert_eq!(
        FilenameNormalizer::derive_package_name("Ubuntu.26.04.part01.rar").as_deref(),
        Some("Ubuntu.26.04")
    );
    assert_eq!(
        FilenameNormalizer::derive_package_name("Archive_Backup.r00").as_deref(),
        Some("Archive_Backup")
    );
    assert_eq!(
        FilenameNormalizer::derive_package_name("Dataset.7z.001").as_deref(),
        Some("Dataset")
    );
    assert_eq!(
        FilenameNormalizer::derive_package_name("Game.001.xtm").as_deref(),
        Some("Game")
    );
    assert_eq!(
        FilenameNormalizer::derive_package_name("Movie_part2.mkv").as_deref(),
        Some("Movie")
    );
    assert_eq!(FilenameNormalizer::derive_package_name(""), None);

    // Collapses dots, underscores, and double spaces cleanly (LinknameCleaner.cleanPackagename)
    assert_eq!(
        FilenameNormalizer::clean_package_name("My..Cool__Release. .2026", true),
        "My Cool Release 2026"
    );
    assert_eq!(
        FilenameNormalizer::clean_package_name("Keep.Dots_Here", false),
        "Keep.Dots_Here"
    );

    // OS-forbidden characters and Windows trailing dots/spaces
    assert_eq!(
        FilenameNormalizer::clean_filename("bad:file*name?.mkv. "),
        "bad_file_name_.mkv"
    );

    // UTF-8 safe shortening + multipart refusal
    let unicode = ParsedFilename::parse("日本語ファイル名テスト.mkv");
    assert_eq!(
        FilenameNormalizer::shorten_filename(&unicode, 8).as_deref(),
        Some("日本語フ.mkv")
    );
    let multipart = ParsedFilename::parse("Release.part01.rar");
    assert_eq!(FilenameNormalizer::shorten_filename(&multipart, 10), None);
}

#[test]
fn extract_urls_handles_html_punctuation_parens_and_dedup() {
    let clipboard = r#"
        Check https://Example.COM/files/My%20Archive.part01.rar, and also:
        <a href="https://example.com/files/My%20Archive.part01.rar">duplicate</a>
        <a href="https://en.wikipedia.org/wiki/Rust_(programming_language)">wiki</a>
        (see https://cdn.example.org/dir/file.zip).
        ftp://mirror.example.net/pub/
    "#;

    let links = extract_urls(clipboard);
    assert_eq!(links.len(), 4);

    assert_eq!(
        links[0].url,
        "https://example.com/files/My%20Archive.part01.rar"
    );
    assert_eq!(links[0].host, "example.com");
    assert_eq!(
        links[0].suggested_filename.as_deref(),
        Some("My Archive.part01.rar")
    );

    assert_eq!(
        links[1].url,
        "https://en.wikipedia.org/wiki/Rust_(programming_language)"
    );
    assert_eq!(links[2].url, "https://cdn.example.org/dir/file.zip");
    assert_eq!(links[2].suggested_filename.as_deref(), Some("file.zip"));
    let page = extract_urls("https://www.example.com/video/123/some-video-title/");
    assert_eq!(
        page[0].suggested_filename.as_deref(),
        Some("some-video-title")
    );

    assert_eq!(links[3].url, "ftp://mirror.example.net/pub/");
    assert_eq!(links[3].suggested_filename.as_deref(), Some("pub"));
}

#[test]
fn link_filter_engine_evaluates_size_type_wildcard_regex_and_exceptions() {
    let rules = vec![
        FilterRule {
            id: "allow-vip".to_owned(),
            name: "Allow VIP host".to_owned(),
            enabled: true,
            accept_exception: true,
            filename_filter: None,
            hoster_filter: Some(RegexFilter {
                enabled: true,
                pattern: "vip.example.org".to_owned(),
                use_regex: false,
                match_type: RegexMatchType::Equals,
            }),
            url_filter: None,
            filesize_filter: None,
            filetype_filter: None,
        },
        FilterRule {
            id: "drop-small-samples".to_owned(),
            name: "Drop small samples".to_owned(),
            enabled: true,
            accept_exception: false,
            filename_filter: Some(RegexFilter {
                enabled: true,
                pattern: "*sample*".to_owned(),
                use_regex: false,
                match_type: RegexMatchType::Contains,
            }),
            hoster_filter: None,
            url_filter: None,
            filesize_filter: Some(FilesizeFilter {
                enabled: true,
                from: 0,
                to: 50 * 1024 * 1024,
                match_type: SizeMatchType::Between,
            }),
            filetype_filter: Some(FiletypeFilter {
                enabled: true,
                types: vec![FileType::Video],
                custom_extensions: vec!["nfo".to_owned()],
                match_type: FiletypeMatchType::Is,
            }),
        },
    ];

    let engine = LinkFilterEngine::compile(&rules).expect("compile rules");

    let sample_ctx = FilterContext {
        url: "https://cdn.example.net/movie_sample.mkv",
        host: "cdn.example.net",
        filename: "movie_sample.mkv",
        file_size: Some(10 * 1024 * 1024),
        file_type: FileType::Video,
    };
    assert_eq!(
        engine.evaluate(&sample_ctx),
        FilterDecision::Drop {
            rule_name: "Drop small samples".to_owned()
        }
    );

    // Exception rule overrides drop rule for vip.example.org
    let vip_ctx = FilterContext {
        host: "vip.example.org",
        ..sample_ctx
    };
    assert_eq!(engine.evaluate(&vip_ctx), FilterDecision::Accept);

    // Larger than 50 MiB is not dropped
    let large_ctx = FilterContext {
        file_size: Some(100 * 1024 * 1024),
        ..sample_ctx
    };
    assert_eq!(engine.evaluate(&large_ctx), FilterDecision::Accept);
}

#[test]
fn packagizer_variables_and_multipart_package_grouping() {
    // Direct variable expansion check
    let ctx = RuleEvalContext {
        org_filename: "Show.S01E02.mkv",
        org_filename_without_ext: "Show.S01E02",
        org_filetype: "mkv",
        package_name: "Show S01",
        org_package_name: "Show S01E02",
        hoster: "cdn.example.org",
        default_download_path: "/downloads",
        filename_captures: vec![
            "Show.S01E02.mkv".to_owned(),
            "Show".to_owned(),
            "S01".to_owned(),
        ],
        hoster_captures: Vec::new(),
        source_captures: Vec::new(),
    };
    assert_eq!(
        expand_variables(
            "<jd:default_download_path>/<jd:orgfilename:1>/<jd:orgfilename:2>/<jd:packagename />",
            &ctx
        ),
        "/downloads/Show/S01/Show S01"
    );

    // Group multipart RAR parts into one package with subfolder-by-package rule
    let rules = vec![PackageRule {
        name: "Subfolder by package".to_owned(),
        enabled: true,
        download_folder: Some("<jd:default_download_path>/<jd:packagename>".to_owned()),
        auto_extract: Some(true),
        ..PackageRule::default()
    }];
    let engine = PackageRuleEngine::compile(&rules).expect("compile package rules");

    let links = vec![
        GrabbedLink::new(
            "https://cdn.example.org/Alpha_Release.part01.rar".to_owned(),
            "cdn.example.org".to_owned(),
            "Alpha_Release.part01.rar".to_owned(),
        ),
        GrabbedLink::new(
            "https://cdn.example.org/Alpha_Release.part02.rar".to_owned(),
            "cdn.example.org".to_owned(),
            "Alpha_Release.part02.rar".to_owned(),
        ),
        GrabbedLink::new(
            "https://cdn.example.org/notes.pdf".to_owned(),
            "cdn.example.org".to_owned(),
            "notes.pdf".to_owned(),
        ),
    ];

    let packages = group_into_packages(links, "/downloads", &engine);
    assert_eq!(packages.len(), 2);
    assert_eq!(packages[0].name, "Alpha Release");
    assert_eq!(packages[0].download_folder, "/downloads/Alpha Release");
    assert_eq!(packages[0].links.len(), 2);
    assert_eq!(packages[0].links[0].auto_extract, Some(true));

    assert_eq!(packages[1].name, "notes");
    assert_eq!(packages[1].download_folder, "/downloads/notes");
    assert_eq!(packages[1].links.len(), 1);
}

#[test]
fn special_packages_group_small_and_offline_links_while_exempting_explicit_packages() {
    use fetchdeck_core::linkgrabber::rules::{
        SpecialPackageOptions, group_into_packages_with_options,
    };
    use fetchdeck_core::linkgrabber::{Availability, OFFLINE_PACKAGE_NAME, VARIOUS_PACKAGE_NAME};

    let engine = PackageRuleEngine::default();
    let mut offline_orphan = GrabbedLink::new(
        "https://cdn.example.org/dead.zip".to_owned(),
        "cdn.example.org".to_owned(),
        "dead.zip".to_owned(),
    );
    offline_orphan.availability = Availability::Offline { status: Some(404) };

    let mut offline_for_show = GrabbedLink::new(
        "https://cdn.example.org/Show.part03.rar".to_owned(),
        "cdn.example.org".to_owned(),
        "Show.part03.rar".to_owned(),
    );
    offline_for_show.availability = Availability::Offline { status: Some(404) };

    let mut explicit = GrabbedLink::new(
        "https://cdn.example.org/one.bin".to_owned(),
        "cdn.example.org".to_owned(),
        "one.bin".to_owned(),
    );
    explicit.desired_package = Some("FromContainer".to_owned());
    explicit.ignore_special_packages = true;

    let links = vec![
        GrabbedLink::new(
            "https://cdn.example.org/Show.part01.rar".to_owned(),
            "cdn.example.org".to_owned(),
            "Show.part01.rar".to_owned(),
        ),
        GrabbedLink::new(
            "https://cdn.example.org/Show.part02.rar".to_owned(),
            "cdn.example.org".to_owned(),
            "Show.part02.rar".to_owned(),
        ),
        offline_for_show,
        GrabbedLink::new(
            "https://cdn.example.org/solo.mp4".to_owned(),
            "cdn.example.org".to_owned(),
            "solo.mp4".to_owned(),
        ),
        offline_orphan,
        explicit,
    ];

    let packages = group_into_packages_with_options(
        links,
        "/downloads/<fd:packagename>",
        "/downloads",
        &engine,
        SpecialPackageOptions::default(),
    );

    assert_eq!(packages.len(), 4);
    assert_eq!(packages[0].name, "Show");
    assert_eq!(packages[0].download_folder, "/downloads/<fd:packagename>");
    assert_eq!(packages[0].links.len(), 3);

    assert_eq!(packages[1].name, VARIOUS_PACKAGE_NAME);
    assert_eq!(packages[1].download_folder, "/downloads");
    assert_eq!(packages[1].links.len(), 1);
    assert_eq!(
        packages[1].links[0].desired_package.as_deref(),
        Some("solo")
    );

    assert_eq!(packages[2].name, OFFLINE_PACKAGE_NAME);
    assert_eq!(packages[2].download_folder, "/downloads");
    assert_eq!(packages[2].links.len(), 1);
    assert_eq!(
        packages[2].links[0].desired_package.as_deref(),
        Some("dead")
    );

    assert_eq!(packages[3].name, "FromContainer");
    assert_eq!(packages[3].download_folder, "/downloads/<fd:packagename>");
    assert_eq!(packages[3].links.len(), 1);
}
