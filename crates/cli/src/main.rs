use std::env;
use std::fs;
use std::path::Path;
use std::process::ExitCode;

use fetchdeck_core::container::{ContainerKind, ccf, detect_kind_by_extension, rsdf};

fn main() -> ExitCode {
    let args: Vec<String> = env::args().skip(1).collect();
    match args.as_slice() {
        [cmd, path] if cmd == "decode-container" => run_decode(Path::new(path)),
        _ => {
            eprintln!("Usage: fetchdeck-cli decode-container <path.ccf|path.rsdf>");
            ExitCode::from(2)
        }
    }
}

fn run_decode(path: &Path) -> ExitCode {
    let Some(kind) = detect_kind_by_extension(path) else {
        eprintln!("Unsupported container extension: {}", path.display());
        return ExitCode::FAILURE;
    };

    let result = match kind {
        ContainerKind::Ccf => fs::read(path)
            .map_err(|err| err.to_string())
            .and_then(|bytes| ccf::decode_ccf(&bytes).map_err(|err| err.to_string())),
        ContainerKind::Rsdf => fs::read_to_string(path)
            .map_err(|err| err.to_string())
            .and_then(|text| rsdf::decode_rsdf(&text).map_err(|err| err.to_string())),
        ContainerKind::Dlc => {
            Err("DLC decoding requires a configured DlcKeyResolver (see ADR-007)".to_owned())
        }
    };

    match result {
        Ok(doc) => match serde_json::to_string_pretty(&doc) {
            Ok(json) => {
                println!("{json}");
                ExitCode::SUCCESS
            }
            Err(err) => {
                eprintln!("JSON serialization error: {err}");
                ExitCode::FAILURE
            }
        },
        Err(err) => {
            eprintln!("Container decode error: {err}");
            ExitCode::FAILURE
        }
    }
}
