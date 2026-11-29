use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::Command;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use aes::cipher::{BlockEncrypt, KeyInit, generic_array::GenericArray};
use aes::{Aes128, Aes192};
use fetchdeck_core::container::{dlc, rsdf};
use fetchdeck_core::crypto::base64_encode;

/// Serves `files` over plain HTTP (no Range support) on a background thread.
fn serve_files(files: HashMap<String, Vec<u8>>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let files = Arc::new(files);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let files = Arc::clone(&files);
            std::thread::spawn(move || {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let request = String::from_utf8_lossy(&buf[..n]);
                let path = request.split_whitespace().nth(1).unwrap_or("/");
                let (status, body) = match files.get(path) {
                    Some(data) => ("200 OK", data.as_slice()),
                    None => ("404 Not Found", [].as_slice()),
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                if !request.starts_with("HEAD ") {
                    let _ = stream.write_all(body);
                }
            });
        }
    });
    base
}

fn temp_dir(tag: &str) -> std::path::PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let dir = std::env::temp_dir().join(format!("fetchdeck_cli_{tag}_{nanos}"));
    std::fs::create_dir_all(&dir).expect("temp dir");
    dir
}

fn encode_rsdf(urls: &[String]) -> String {
    let cipher = Aes192::new((&rsdf::RSDF_KEY).into());
    let mut iv = rsdf::RSDF_IV;
    let mut lines = Vec::new();
    for url in urls {
        let mut ct = Vec::with_capacity(url.len());
        for &b in url.as_bytes() {
            let mut block = GenericArray::clone_from_slice(&iv);
            cipher.encrypt_block(&mut block);
            let c = b ^ block[0];
            ct.push(c);
            iv.copy_within(1..16, 0);
            iv[15] = c;
        }
        lines.push(base64_encode(&ct));
    }
    hex::encode_upper(lines.join("\r\n"))
}

#[test]
fn get_downloads_urls_and_reports_failures() {
    let base = serve_files(HashMap::from([("/file.bin".to_owned(), vec![42u8; 4096])]));
    let dir = temp_dir("get");
    let out = Command::new(env!("CARGO_BIN_EXE_fetchdeck-cli"))
        .args(["get", "--dir"])
        .arg(&dir)
        .arg(format!("{base}/file.bin"))
        .output()
        .expect("run cli");
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stdout)
    );
    assert_eq!(
        std::fs::read(dir.join("file.bin")).expect("downloaded"),
        vec![42u8; 4096]
    );

    let missing = Command::new(env!("CARGO_BIN_EXE_fetchdeck-cli"))
        .args(["get", "--dir"])
        .arg(&dir)
        .arg(format!("{base}/missing.bin"))
        .output()
        .expect("run cli");
    assert!(!missing.status.success());
    assert!(String::from_utf8_lossy(&missing.stdout).contains("failed"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn get_container_extracts_multipart_archive_and_failed_archive_exits_cleanly() {
    let work = temp_dir("archive");
    let src = work.join("src");
    std::fs::create_dir_all(&src).expect("src");
    std::fs::write(src.join("a.txt"), "alpha-cli").expect("a");
    std::fs::write(src.join("b.txt"), "bravo-cli").expect("b");
    let archive = work.join("clipack.7z");
    sevenz_rust2::compress_to_path(&src, &archive).expect("compress 7z");
    let raw = std::fs::read(&archive).expect("read 7z");
    let mid = raw.len() / 2;

    let base = serve_files(HashMap::from([
        ("/clipack.7z.001".to_owned(), raw[..mid].to_vec()),
        ("/clipack.7z.002".to_owned(), raw[mid..].to_vec()),
    ]));
    let rsdf_path = work.join("pack.rsdf");
    std::fs::write(
        &rsdf_path,
        encode_rsdf(&[
            format!("{base}/clipack.7z.001"),
            format!("{base}/clipack.7z.002"),
        ]),
    )
    .expect("write rsdf");

    let out_dir = work.join("out");
    let ok = Command::new(env!("CARGO_BIN_EXE_fetchdeck-cli"))
        .args(["get", "--dir"])
        .arg(&out_dir)
        .arg(&rsdf_path)
        .output()
        .expect("run cli container");
    let stdout = String::from_utf8_lossy(&ok.stdout);
    assert!(ok.status.success(), "{stdout}");
    assert!(stdout.contains("extract clipack"), "{stdout}");
    assert_eq!(
        std::fs::read_to_string(out_dir.join("clipack/a.txt")).expect("a"),
        "alpha-cli"
    );
    assert_eq!(
        std::fs::read_to_string(out_dir.join("clipack/b.txt")).expect("b"),
        "bravo-cli"
    );

    // Regression: a failed archive download must exit cleanly instead of waiting for extraction.
    let failed = Command::new(env!("CARGO_BIN_EXE_fetchdeck-cli"))
        .args(["get", "--dir"])
        .arg(&out_dir)
        .arg(format!("{base}/missing.zip"))
        .output()
        .expect("run cli missing archive");
    assert!(!failed.status.success());
    assert!(String::from_utf8_lossy(&failed.stdout).contains("failed"));
    let _ = std::fs::remove_dir_all(&work);
}

fn wrap_dlc_rc(plain_key: &[u8; 16]) -> String {
    let mut inner = base64_encode(plain_key).into_bytes();
    while !inner.len().is_multiple_of(16) {
        inner.push(b' ');
    }
    let cipher = Aes128::new((&dlc::DLC_SERVICE_KEY).into());
    for chunk in inner.as_chunks_mut::<16>().0 {
        let mut block = GenericArray::from(*chunk);
        cipher.encrypt_block(&mut block);
        chunk.copy_from_slice(&block);
    }
    base64_encode(&inner)
}

#[test]
fn get_dlc_key_service_flag_resolves_dlc_container() {
    let payload = vec![7u8; 4096];
    let plain_key = *b"0123456789ABCDEF";
    let key_block_88 = "K".repeat(88);
    let rc = wrap_dlc_rc(&plain_key);
    let dlc_hits = Arc::new(AtomicUsize::new(0));

    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let hits_srv = Arc::clone(&dlc_hits);
    let payload_srv = payload.clone();
    let kb_srv = key_block_88.clone();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let (hits, payload, rc, kb) = (
                Arc::clone(&hits_srv),
                payload_srv.clone(),
                rc.clone(),
                kb_srv.clone(),
            );
            std::thread::spawn(move || {
                let mut buf = [0u8; 8192];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]);
                let mut line = req.lines().next().unwrap_or("").split_whitespace();
                let method = line.next().unwrap_or("GET");
                let path = line.next().unwrap_or("/");
                if method == "POST" && path == "/dlc-key" {
                    let ok = req.contains("srcType=dlc")
                        && req.contains("destType=jdtc6")
                        && req.contains(&kb);
                    let (status, body) = if ok {
                        hits.fetch_add(1, Ordering::SeqCst);
                        ("200 OK", format!("<rc>{rc}</rc>"))
                    } else {
                        ("400 Bad Request", "invalid".to_owned())
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = stream.write_all(resp.as_bytes());
                    return;
                }
                let (status, body) = if path == "/from-dlc.bin" {
                    ("200 OK", payload.as_slice())
                } else {
                    ("404 Not Found", [].as_slice())
                };
                let head = format!(
                    "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                if method != "HEAD" {
                    let _ = stream.write_all(body);
                }
            });
        }
    });

    let work = temp_dir("dlc_flag");
    let url = format!("{base}/from-dlc.bin");
    let xml = format!(
        "<dlc><header><dlcxmlversion>{}</dlcxmlversion></header><content><package name=\"{}\"><file><url>{}</url></file></package></content></dlc>",
        base64_encode(b"20_02_2008"),
        base64_encode(b"CliDlc"),
        base64_encode(url.as_bytes()),
    );
    let dlc_text = format!(
        "{}{key_block_88}",
        dlc::encrypt_dlc_payload(&xml, &plain_key).expect("encrypt dlc")
    );
    let dlc_path = work.join("sample.dlc");
    std::fs::write(&dlc_path, dlc_text).expect("write dlc");

    let out_dir = work.join("out");
    let out = Command::new(env!("CARGO_BIN_EXE_fetchdeck-cli"))
        .args(["get", "--dir"])
        .arg(&out_dir)
        .args(["--dlc-key-service", &format!("{base}/dlc-key")])
        .arg(&dlc_path)
        .output()
        .expect("run cli dlc");
    assert!(
        out.status.success(),
        "stdout: {}\nstderr: {}",
        String::from_utf8_lossy(&out.stdout),
        String::from_utf8_lossy(&out.stderr)
    );
    assert_eq!(dlc_hits.load(Ordering::SeqCst), 1);
    assert_eq!(
        std::fs::read(out_dir.join("from-dlc.bin")).expect("downloaded"),
        payload
    );
    let _ = std::fs::remove_dir_all(&work);
}
