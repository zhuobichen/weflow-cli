//! weflow-core command: `wordcloud`
//!
//! Reads one JSON request on stdin:
//!   { texts: [..], dict: "/path/to/jieba/dict.txt",
//!     url: "<regex>", strip: "<chars>",
//!     stopwords: [..], noise: [..], excluded: [..], top: 64 }
//! and writes one JSON response on stdout:
//!   { success: true, engine: "jieba-rs", messages: N,
//!     words: [{ word, count }, ...] }   // top N, count desc
//!
//! The tokenization/filter rules mirror `scripts/annual_report.py` so the
//! Python side can fall back transparently when this binary is unavailable.

use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{BufReader, Read};
use std::time::Instant;

use jieba_rs::Jieba;
use regex::RegexBuilder;
use serde_json::{json, Value};

fn strings(value: &Value, key: &str) -> HashSet<String> {
    value
        .get(key)
        .and_then(Value::as_array)
        .map(|items| {
            items
                .iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn fail(message: &str) -> ! {
    println!(
        "{}",
        json!({"success": false, "error": message})
    );
    std::process::exit(1);
}

fn is_all_digits(s: &str) -> bool {
    !s.is_empty() && s.chars().all(|c| c.is_numeric())
}

fn main() {
    let mut input = String::new();
    if std::io::stdin().read_to_string(&mut input).is_err() {
        fail("stdin read failed");
    }
    let req: Value = match serde_json::from_str(&input) {
        Ok(v) => v,
        Err(e) => fail(&format!("invalid request json: {e}")),
    };
    let texts: Vec<&str> = req
        .get("texts")
        .and_then(Value::as_array)
        .map(|arr| arr.iter().filter_map(Value::as_str).collect())
        .unwrap_or_default();
    let dict_path = match req.get("dict").and_then(Value::as_str) {
        Some(p) if !p.is_empty() => p,
        _ => fail("missing dict path"),
    };
    let url_pattern = req
        .get("url")
        .and_then(Value::as_str)
        .unwrap_or(r"https?://\S+");
    let strip_chars = req.get("strip").and_then(Value::as_str).unwrap_or("");
    let top = req
        .get("top")
        .and_then(Value::as_u64)
        .unwrap_or(64)
        .clamp(1, 512) as usize;

    // Python `_URL_RE` is compiled with re.I; keep the same case-insensitive
    // behavior so HTTPS://EXAMPLE.COM and WWW.FOO.COM are stripped too.
    let url_re = match RegexBuilder::new(url_pattern).case_insensitive(true).build() {
        Ok(r) => r,
        Err(e) => fail(&format!("invalid url regex: {e}")),
    };
    let stop = strings(&req, "stopwords");
    let noise = strings(&req, "noise");
    let excluded = strings(&req, "excluded");

    let mut dict = match File::open(dict_path) {
        Ok(f) => BufReader::new(f),
        Err(e) => fail(&format!("open dict failed: {e}")),
    };
    let jieba = match Jieba::with_dict(&mut dict) {
        Ok(j) => j,
        Err(e) => fail(&format!("load dict failed: {e}")),
    };

    let started = Instant::now();
    let mut counts: HashMap<String, u64> = HashMap::new();
    for text in &texts {
        let clean = url_re.replace_all(text, " ");
        let mut count_token = |piece: &str| {
            let tok = piece
                .trim()
                .trim_matches(|c: char| strip_chars.contains(c))
                .to_lowercase();
            let n = tok.chars().count();
            if n < 2 || n > 12 {
                return;
            }
            if stop.contains(&tok) || noise.contains(&tok) || excluded.contains(&tok) {
                return;
            }
            if tok.starts_with("wxid") || tok.contains("@chatroom") || tok.starts_with("http") {
                return;
            }
            if is_all_digits(&tok) {
                return;
            }
            // Python uses re.fullmatch(r"[\W_]+", tok): only drop a token when
            // the whole token is non-alphanumeric/punctuation. is_match() here
            // would wrongly drop 3.5 / 5% / c++ / foo_bar.
            if tok.chars().all(|c| !c.is_alphanumeric()) {
                return;
            }
            *counts.entry(tok).or_insert(0) += 1;
        };
        // Python jieba treats c++ / c# as single tokens; keep the same shim.
        for token in jieba.cut(&clean, true) {
            let w = token.word;
            if w.eq_ignore_ascii_case("c++") || w.eq_ignore_ascii_case("c#") {
                count_token(w);
                continue;
            }
            if w.is_ascii() {
                // Python jieba's HMM/finalseg splits an ASCII run as
                // [a-zA-Z0-9]+(?:\.\d+)?%? and emits other separators
                // individually. jieba-rs keeps some separators glued.
                let bytes = w.as_bytes();
                let mut i = 0;
                while i < bytes.len() {
                    if bytes[i].is_ascii_alphanumeric() {
                        let start = i;
                        while i < bytes.len() && bytes[i].is_ascii_alphanumeric() {
                            i += 1;
                        }
                        if i + 1 < bytes.len()
                            && bytes[i] == b'.'
                            && bytes[i + 1].is_ascii_digit()
                        {
                            i += 1;
                            while i < bytes.len() && bytes[i].is_ascii_digit() {
                                i += 1;
                            }
                        }
                        if i < bytes.len() && bytes[i] == b'%' {
                            i += 1;
                        }
                        count_token(&w[start..i]);
                    } else {
                        count_token(&w[i..i + 1]);
                        i += 1;
                    }
                }
            } else {
                count_token(w);
            }
        }
    }

    let mut rows: Vec<(String, u64)> = counts.into_iter().collect();
    rows.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    rows.truncate(top);
    let words: Vec<Value> = rows
        .into_iter()
        .map(|(word, count)| json!({"word": word, "count": count}))
        .collect();
    println!(
        "{}",
        json!({
            "success": true,
            "engine": "jieba-rs",
            "messages": texts.len(),
            "elapsed_ms": started.elapsed().as_millis() as u64,
            "words": words,
        })
    );
}
