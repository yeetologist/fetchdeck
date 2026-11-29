use std::io::Cursor;

use fetchdeck_core::checksum::{
    ChecksumError, ChecksumKind, ChecksumSpec, verify_bytes, verify_reader,
};
use fetchdeck_core::crypto::base64_encode;
use fetchdeck_core::engine::byte_map::{ByteMapError, ByteRangeMap, ByteRangeSnapshot, ByteSpan};
use fetchdeck_core::engine::chunk::{
    ChunkErrorKind, ChunkRange, ChunkRangeError, ChunkScheduler, ChunkSchedulerConfig,
};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
struct BoundedVec {
    from: u64,
    to: u64,
    length: u64,
    loaded: u64,
    position: u64,
    header_closed: String,
    header_open: String,
}

#[derive(Debug, Deserialize)]
struct OpenVec {
    from: u64,
    length: i64,
    header_closed: String,
}

#[derive(Debug, Deserialize)]
struct UnboundedVec {
    range_requested: bool,
    header_closed: String,
}

#[derive(Debug, Deserialize)]
struct DigestVec {
    name: String,
    data_hex: String,
    sha512: String,
    sha384: String,
    sha256: String,
    sha224: String,
    sha1: String,
    md5: String,
    crc32c: String,
    crc32: String,
}

#[derive(Debug, Deserialize)]
struct Unit02Vectors {
    chunk_bounded: BoundedVec,
    chunk_open: OpenVec,
    chunk_unbounded: UnboundedVec,
    digests: Vec<DigestVec>,
}

fn load_vectors() -> Unit02Vectors {
    serde_json::from_str(include_str!("fixtures/chunk_checksum_vectors.json"))
        .expect("valid Java 25 unit-02 oracle fixture JSON")
}

#[test]
fn java25_oracle_chunk_range_parity() {
    let v = load_vectors();

    let mut bounded =
        ChunkRange::new(v.chunk_bounded.from, Some(v.chunk_bounded.to)).expect("valid range");
    bounded.inc_loaded(v.chunk_bounded.loaded);
    assert_eq!(bounded.length(), Some(v.chunk_bounded.length));
    assert_eq!(bounded.position(), v.chunk_bounded.position);
    assert_eq!(bounded.range_header(false), v.chunk_bounded.header_closed);
    assert_eq!(bounded.range_header(true), v.chunk_bounded.header_open);
    assert!(bounded.is_range_requested());

    let open = ChunkRange::open_from(v.chunk_open.from);
    assert_eq!(v.chunk_open.length, -1);
    assert_eq!(open.length(), None);
    assert_eq!(open.range_header(false), v.chunk_open.header_closed);

    let unbounded = ChunkRange::unbounded();
    assert_eq!(
        unbounded.is_range_requested(),
        v.chunk_unbounded.range_requested
    );
    assert_eq!(
        unbounded.range_header(false),
        v.chunk_unbounded.header_closed
    );

    assert_eq!(
        ChunkRange::new(100, Some(99)),
        Err(ChunkRangeError::InvalidBounds { from: 100, to: 99 })
    );
}

#[test]
fn java25_oracle_digests_and_pure_java_crc32c_parity() {
    let v = load_vectors();
    for entry in &v.digests {
        let data = hex::decode(&entry.data_hex).expect("valid data hex");
        let checks = [
            (ChecksumKind::Sha512, entry.sha512.as_str()),
            (ChecksumKind::Sha384, entry.sha384.as_str()),
            (ChecksumKind::Sha256, entry.sha256.as_str()),
            (ChecksumKind::Sha224, entry.sha224.as_str()),
            (ChecksumKind::Sha1, entry.sha1.as_str()),
            (ChecksumKind::Md5, entry.md5.as_str()),
            (ChecksumKind::Crc32c, entry.crc32c.as_str()),
            (ChecksumKind::Crc32, entry.crc32.as_str()),
        ];

        for (kind, expected_hex) in checks {
            let spec =
                ChecksumSpec::new(expected_hex, kind, true, false).expect("valid spec from oracle");
            let res = verify_bytes(spec.clone(), &data);
            assert!(
                res.matches(),
                "mismatch on {} ({kind:?}): expected {expected_hex}, got {}",
                entry.name,
                res.actual_hex
            );

            let mut cursor = Cursor::new(&data);
            let stream_res = verify_reader(spec, &mut cursor).expect("reader verify");
            assert!(stream_res.matches());
        }
    }

    // Standard ISO/IEC 10118-3 Whirlpool test vector for empty string
    let whirlpool_empty = "19fa61d75522a4669b44e39c1d2e1726c530232130d407f89afee0964997f7a73e83be698b288febcf88e3e03c4f0757ea8964e59b63d93708b138cc42a66eb3";
    let spec = ChecksumSpec::new(whirlpool_empty, ChecksumKind::Whirlpool, true, false)
        .expect("whirlpool spec");
    assert!(verify_bytes(spec, b"").matches());
}

#[test]
fn byte_range_map_merge_skip_unmarked_and_snapshot() {
    let mut map = ByteRangeMap::with_final_size(100);
    assert_eq!(map.marked_bytes(), 0);
    assert_eq!(map.unmarked_bytes(), Some(100));
    assert!(!map.is_complete());
    assert_eq!(
        map.unmarked_areas(),
        vec![ChunkRange::new(0, Some(99)).expect("range")]
    );

    // Mark middle chunk first (verifies leading gap [0, 49] is emitted!)
    let m1 = map.mark(50, 20).expect("mark middle");
    assert_eq!(m1.newly_marked, 20);
    assert!(!m1.is_overlapping());
    assert_eq!(
        map.unmarked_areas(),
        vec![
            ChunkRange::new(0, Some(49)).expect("lead"),
            ChunkRange::new(70, Some(99)).expect("tail"),
        ]
    );

    // Mark [0, 10) and verify skippable (matching FileBytesMap.main example)
    map.mark(0, 10).expect("mark start");
    assert_eq!(map.skippable(4, 10), 6);
    assert_eq!(map.skippable(0, 5), 5);
    assert_eq!(map.skippable(10, 5), 0);

    // Overlap & bridge across [0, 10) and [50, 70) via [4, 55)
    let bridge = map.mark(4, 55).expect("bridge merge");
    assert_eq!(bridge.overlapped, 6 + 9); // [4..10) + [50..59)
    assert_eq!(bridge.newly_marked, 40); // [10..50)
    assert_eq!(
        map.spans(),
        &[ByteSpan {
            begin: 0,
            length: 70
        }]
    );
    assert_eq!(map.marked_bytes(), 70);

    // Prefix overlap before an existing span (fixes Java FileBytesMap bug!)
    let mut prefix_map = ByteRangeMap::with_final_size(100);
    prefix_map.mark(20, 10).expect("mark 20..30");
    let pre = prefix_map.mark(10, 15).expect("mark 10..25");
    assert_eq!(pre.overlapped, 5);
    assert_eq!(pre.newly_marked, 10);
    assert_eq!(
        prefix_map.spans(),
        &[ByteSpan {
            begin: 10,
            length: 20
        }]
    );

    // Snapshot serde roundtrip for turso persistence
    let snap = map.snapshot();
    let json = serde_json::to_string(&snap).expect("serialize snapshot");
    let decoded: ByteRangeSnapshot = serde_json::from_str(&json).expect("deserialize snapshot");
    let restored = ByteRangeMap::from_snapshot(&decoded).expect("restore");
    assert_eq!(restored, map);

    // Finish remaining [70, 100)
    map.mark(70, 30).expect("mark tail");
    assert!(map.is_complete());
    assert_eq!(map.unmarked_areas(), Vec::<ChunkRange>::new());

    // Error bounds checks
    assert_eq!(map.mark(0, 0), Err(ByteMapError::ZeroLength));
    assert_eq!(
        map.mark(95, 10),
        Err(ByteMapError::ExceedsFinalSize {
            final_size: 100,
            end_exclusive: 105
        })
    );
    assert_eq!(map.mark(u64::MAX, 1), Err(ByteMapError::RangeOverflow));

    // Zero-length file is immediately complete with no unmarked areas
    let empty_file = ByteRangeMap::with_final_size(0);
    assert!(empty_file.is_complete());
    assert_eq!(empty_file.unmarked_areas(), Vec::<ChunkRange>::new());
}

#[test]
fn chunk_scheduler_planning_splitting_and_backoff() {
    let mut scheduler = ChunkScheduler::new(ChunkSchedulerConfig {
        max_chunks: 4,
        max_jump_length: 10 * 1024 * 1024,
        min_chunk_split_size: 256 * 1024,
        initial_min_chunk_size: 10 * 1024 * 1024,
    });

    // Non-range server -> single unbounded chunk only when idle
    let map_40m = ByteRangeMap::with_final_size(40 * 1024 * 1024);
    let c0 = scheduler
        .plan_next_chunk(&map_40m, &[], false)
        .expect("unbounded");
    assert!(!c0.is_range_requested());
    assert_eq!(scheduler.plan_next_chunk(&map_40m, &[c0], false), None);

    // Unknown final size -> single open-ended chunk only when idle
    let map_unknown = ByteRangeMap::new();
    let u0 = scheduler
        .plan_next_chunk(&map_unknown, &[], true)
        .expect("open");
    assert_eq!(u0.from(), 0);
    assert_eq!(u0.to(), None);
    assert_eq!(scheduler.plan_next_chunk(&map_unknown, &[u0], true), None);

    // Known 40 MiB file -> first chunk covers [0..40MiB-1], second splits into upper half
    let first = scheduler
        .plan_next_chunk(&map_40m, &[], true)
        .expect("first chunk");
    assert_eq!(first.from(), 0);
    assert_eq!(first.to(), Some(40 * 1024 * 1024 - 1));

    let second = scheduler
        .plan_next_chunk(&map_40m, std::slice::from_ref(&first), true)
        .expect("split chunk");
    assert!(second.from() > first.from());
    assert_eq!(second.to(), first.to());

    // Error backoff lowers max_chunks on Range error, leaves unchanged on Abort
    assert_eq!(
        scheduler.reduce_max_chunks_on_error(ChunkErrorKind::Abort, 1),
        4
    );
    assert_eq!(
        scheduler.reduce_max_chunks_on_error(ChunkErrorKind::Range, 1),
        1
    );
    assert_eq!(scheduler.plan_next_chunk(&map_40m, &[first], true), None);
}

#[test]
fn checksum_spec_parsing_strength_and_serialization() {
    let md5_hex = "d41d8cd98f00b204e9800998ecf8427e";
    let sha256_hex = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

    // Auto-detect by length
    let auto_md5 = ChecksumSpec::parse(md5_hex, None, true, false).expect("auto md5");
    assert_eq!(auto_md5.kind(), ChecksumKind::Md5);
    let auto_sha256 = ChecksumSpec::parse(sha256_hex, None, true, false).expect("auto sha256");
    assert_eq!(auto_sha256.kind(), ChecksumKind::Sha256);

    // Strength ordering: SHA256 > MD5 > None
    assert!(auto_sha256.is_stronger_than(Some(&auto_md5)));
    assert!(!auto_md5.is_stronger_than(Some(&auto_sha256)));
    assert!(auto_md5.is_stronger_than(None));

    // Prefix parsing: [SHA-256] and crc32c:
    let bracket =
        ChecksumSpec::parse(&format!("[SHA-256] {sha256_hex}"), None, true, false).expect("prefix");
    assert_eq!(bracket, auto_sha256);

    let crc32c =
        ChecksumSpec::parse("CRC32C: 00000000", None, true, false).expect("explicit crc32c");
    assert_eq!(crc32c.kind(), ChecksumKind::Crc32c);
    assert!(!ChecksumKind::Crc32c.is_auto_mode());
    assert!(!ChecksumKind::Whirlpool.is_auto_mode());

    // Short CRC32 left-zero-padding
    let short_crc =
        ChecksumSpec::new("1A2B3C", ChecksumKind::Crc32, true, false).expect("padded crc32");
    assert_eq!(short_crc.hash(), "001a2b3c");

    // Base64-encoded MD5 digest
    let md5_b64 = base64_encode(&hex::decode(md5_hex).expect("hex"));
    let from_b64 = ChecksumSpec::new(&md5_b64, ChecksumKind::Md5, true, false).expect("b64 md5");
    assert_eq!(from_b64.hash(), md5_hex);

    // Export/import roundtrip (4-part and legacy 3-part)
    let exported = auto_sha256.export_string();
    assert_eq!(
        ChecksumSpec::import_string(&exported).expect("import 4-part"),
        auto_sha256
    );
    let legacy = format!("MD5|0|{md5_hex}");
    let imported_legacy = ChecksumSpec::import_string(&legacy).expect("import 3-part");
    assert_eq!(imported_legacy.kind(), ChecksumKind::Md5);
    assert!(!imported_legacy.is_trustworthy());
    assert!(!imported_legacy.is_forced());

    assert!(matches!(
        ChecksumSpec::parse("not-a-hash", None, true, false),
        Err(ChecksumError::Unrecognized(_))
    ));
}

#[test]
fn byte_range_map_randomized_oracle_invariants() {
    const FILE_LEN: usize = 1024;
    let mut map = ByteRangeMap::with_final_size(FILE_LEN as u64);
    let mut bitmap = [false; FILE_LEN];

    // Deterministic xorshift64 PRNG (zero extra crate dependencies)
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut next_u64 = || {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        state
    };

    for _ in 0..200 {
        let begin = usize::try_from(next_u64() % (FILE_LEN as u64)).expect("in bounds");
        let max_len = (FILE_LEN - begin).min(128);
        let len = usize::try_from((next_u64() % (max_len as u64)) + 1).expect("in bounds");

        let mut expected_overlap = 0u64;
        for slot in &mut bitmap[begin..begin + len] {
            if *slot {
                expected_overlap += 1;
            } else {
                *slot = true;
            }
        }
        let expected_new = (len as u64) - expected_overlap;

        let outcome = map
            .mark(begin as u64, len as u64)
            .expect("valid random mark");
        assert_eq!(outcome.newly_marked, expected_new);
        assert_eq!(outcome.overlapped, expected_overlap);

        // Invariant 1: spans are strictly sorted, non-overlapping, and non-adjacent.
        let spans = map.spans();
        for pair in spans.windows(2) {
            assert!(pair[0].end_exclusive() < pair[1].begin);
        }

        // Invariant 2: marked_bytes == bitmap count == sum(span lengths).
        let bitmap_marked = bitmap.iter().filter(|&&b| b).count() as u64;
        let span_sum: u64 = spans.iter().map(|s| s.length).sum();
        assert_eq!(map.marked_bytes(), bitmap_marked);
        assert_eq!(span_sum, bitmap_marked);
        assert_eq!(
            map.unmarked_bytes(),
            Some((FILE_LEN as u64) - bitmap_marked)
        );

        // Invariant 3: unmarked_areas cover exact remaining bytes.
        let unmarked = map.unmarked_areas();
        let unmarked_sum: u64 = unmarked.iter().filter_map(ChunkRange::length).sum();
        assert_eq!(unmarked_sum, (FILE_LEN as u64) - bitmap_marked);

        // Invariant 4: skippable matches bitmap oracle at probe offsets.
        let probe_pos = usize::try_from(next_u64() % (FILE_LEN as u64)).expect("in bounds");
        let probe_len = usize::try_from((next_u64() % 64) + 1)
            .expect("in bounds")
            .min(FILE_LEN - probe_pos);
        let expected_skip = bitmap[probe_pos..probe_pos + probe_len]
            .iter()
            .take_while(|&&b| b)
            .count() as u64;
        assert_eq!(
            map.skippable(probe_pos as u64, probe_len as u64),
            expected_skip
        );

        // Invariant 5: snapshot roundtrip preserves exact map state.
        let restored = ByteRangeMap::from_snapshot(&map.snapshot()).expect("snapshot restore");
        assert_eq!(restored, map);
    }
}
