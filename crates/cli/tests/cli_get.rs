use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::Command;

/// Serves one 4 KiB file over plain HTTP (no Range support) on a background thread.
fn serve_file() -> String {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 4096];
            let n = stream.read(&mut buf).unwrap_or(0);
            let request = String::from_utf8_lossy(&buf[..n]);
            let body = if request.contains("/file.bin") {
                vec![42u8; 4096]
            } else {
                Vec::new()
            };
            let status = if body.is_empty() {
                "404 Not Found"
            } else {
                "200 OK"
            };
            let head = format!(
                "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            if !request.starts_with("HEAD ") {
                let _ = stream.write_all(&body);
            }
        }
    });
    base
}

#[test]
fn get_downloads_urls_and_reports_failures() {
    let base = serve_file();
    let dir = std::env::temp_dir().join(format!("fetchdeck_cli_get_{}", std::process::id()));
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
}
