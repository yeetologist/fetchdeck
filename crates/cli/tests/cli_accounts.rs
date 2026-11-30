use std::io::Write;
use std::path::Path;
use std::process::{Command, Output, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

fn cli(data: &Path, args: &[&str], stdin: &str) -> Output {
    let mut child = Command::new(env!("CARGO_BIN_EXE_fetchdeck-cli"))
        .env("FETCHDECK_DATA_DIR", data)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .expect("run cli");
    child
        .stdin
        .take()
        .expect("stdin")
        .write_all(stdin.as_bytes())
        .expect("write stdin");
    child.wait_with_output().expect("cli output")
}

fn stdout(out: &Output) -> String {
    assert!(
        out.status.success(),
        "{}",
        String::from_utf8_lossy(&out.stderr)
    );
    String::from_utf8_lossy(&out.stdout).into_owned()
}

#[test]
fn accounts_add_list_disable_remove() {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    let data = std::env::temp_dir().join(format!("fetchdeck_cli_accounts_{nanos}"));
    let plugins = data.join("plugins");
    std::fs::create_dir_all(&plugins).expect("plugin dir");
    std::fs::copy(
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugin-rt/tests/fixtures/account-hoster.js"),
        plugins.join("account-hoster.js"),
    )
    .expect("copy fixture");
    let secret = "hunter2-secret";

    let empty = cli(
        &data,
        &["accounts", "add", "test.account-hoster", "good"],
        "\n",
    );
    assert!(!empty.status.success());
    let unknown = cli(&data, &["accounts", "add", "nope", "good"], "x\n");
    assert!(!unknown.status.success());
    assert!(String::from_utf8_lossy(&unknown.stderr).contains("does not support accounts"));

    let added = stdout(&cli(
        &data,
        &["accounts", "add", "test.account-hoster", "good"],
        &format!("{secret}\r\nignored\n"),
    ));
    assert!(
        added.contains(" good enabled valid premium=true"),
        "{added}"
    );
    let id = added.split_whitespace().next().expect("id").to_owned();

    let listed = stdout(&cli(&data, &["accounts", "list"], ""));
    assert!(
        listed.contains(&id) && listed.contains("traffic=1048576"),
        "{listed}"
    );
    assert!(!listed.contains(secret) && !added.contains(secret));

    stdout(&cli(&data, &["accounts", "disable", &id], ""));
    let listed = stdout(&cli(&data, &["accounts", "list"], ""));
    assert!(listed.contains(" good disabled "), "{listed}");

    let rechecked = stdout(&cli(&data, &["accounts", "recheck", &id], ""));
    assert!(rechecked.starts_with(&id), "{rechecked}");

    stdout(&cli(&data, &["accounts", "remove", &id], ""));
    assert!(!stdout(&cli(&data, &["accounts", "list"], "")).contains(&id));
    assert!(
        !cli(&data, &["accounts", "remove", &id], "")
            .status
            .success()
    );
    let _ = std::fs::remove_dir_all(&data);
}
