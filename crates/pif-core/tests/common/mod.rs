#![allow(dead_code)]
use std::path::PathBuf;

pub fn fixtures_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("..").join("..").join("fixtures")
}

pub fn gif(name: &str) -> Vec<u8> {
    let p = fixtures_dir().join("gifs").join(format!("{name}.gif"));
    std::fs::read(&p).unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()))
}

pub fn expected_rgba(name: &str) -> Vec<u8> {
    let p = fixtures_dir().join("expected").join(format!("{name}.rgba"));
    std::fs::read(&p).unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()))
}

pub fn manifest(name: &str) -> serde_json::Value {
    let p = fixtures_dir().join("expected").join(format!("{name}.json"));
    let s = std::fs::read_to_string(&p).unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()));
    serde_json::from_str(&s).expect("manifest is valid JSON")
}

pub fn fixture_names() -> Vec<String> {
    let p = fixtures_dir().join("manifest.json");
    let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(p).unwrap()).unwrap();
    v["fixtures"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_string()).collect()
}

pub fn count(hay: &[u8], needle: &[u8]) -> usize {
    if hay.len() < needle.len() {
        return 0;
    }
    (0..=hay.len() - needle.len()).filter(|&i| &hay[i..i + needle.len()] == needle).count()
}

pub fn extract_xmp(pdf: &[u8]) -> String {
    let s = String::from_utf8_lossy(pdf).into_owned();
    let start = s.find("<?xpacket begin").expect("xpacket begin");
    let end_marker = "<?xpacket end=\"w\"?>";
    let end = s.find(end_marker).expect("xpacket end") + end_marker.len();
    s[start..end].to_string()
}
