//! Writes the PDF produced by pif-core for every decodable fixture to a directory so that
//! tools/verify_pdfs.py can check them with software that shares no code with this crate
//! (qpdf, poppler, pikepdf). Also produces the sample PDFs kept in fixtures/pdfs.
//!
//! Directory: $PIF_PDF_OUT, default <workspace>/target/pif-pdfs. This is a test, not a CLI.

mod common;
use common::*;
use pif_core::{convert_gif, ConvertOptions};
use std::path::PathBuf;

#[test]
fn emit_pdfs_for_independent_verification() {
    let out: PathBuf = std::env::var("PIF_PDF_OUT")
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("target").join("pif-pdfs"));
    std::fs::create_dir_all(&out).expect("create output directory");

    let mut written = 0;
    for name in fixture_names() {
        if !manifest(&name)["expectError"].is_null() {
            continue;
        }
        let options = ConvertOptions {
            original_file_name: Some(format!("{name}.gif")),
            created_unix_ms: Some(1_764_547_200_000), // fixed: the output is reproducible
            ..ConvertOptions::default()
        };
        let result = convert_gif(&gif(&name), options, |_| {}).unwrap_or_else(|e| panic!("{name}: {e} ({})", e.detail()));
        std::fs::write(out.join(format!("{name}.pdf")), &result.pdf).expect("write pdf");
        written += 1;
    }
    assert!(written >= 17, "expected at least 17 PDFs, wrote {written}");
}

#[test]
fn output_is_reproducible() {
    let run = || {
        let options = ConvertOptions {
            original_file_name: Some("partial-frame.gif".into()),
            created_unix_ms: Some(1_764_547_200_000),
            ..ConvertOptions::default()
        };
        convert_gif(&gif("partial-frame"), options, |_| {}).unwrap().pdf
    };
    assert_eq!(run(), run(), "the same input and options must give byte-identical PDFs");
}
