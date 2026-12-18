//! The one door from the webviews to the server.
//!
//! The server has no CORS rules, and the Device Token should not sit in a webview's memory
//! anyway, so the webviews never call the server themselves. They call the `api_request`
//! command (see `commands.rs`), which lands here: the address comes from the settings, the
//! token from the Credential Manager, and only the server's `/mining/` routes (and `/health`)
//! can be reached. A webview cannot aim a request at another host, nor read the token.
//!
//! The reply travels back as one binary message: a four-byte big-endian length, that many
//! bytes of JSON (`{"status":200,"contentType":"application/json"}`), then the body.

use std::time::Duration;

use serde::Serialize;

/// The routes a Scanner webview may call. The Scanner only mines (ADR 0021).
const ALLOWED_PREFIXES: &[&str] = &["/mining/", "/health"];

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum ApiError {
    /// The server address is not set.
    NotConfigured,
    /// No Device Token is saved.
    NoToken,
    /// The webview asked for something this door does not carry.
    BadRequest(String),
    /// The request did not complete: unreachable, timed out, or the connection broke.
    Network(String),
}

#[derive(Debug, PartialEq, Eq)]
pub struct ApiRequest {
    pub method: reqwest::Method,
    /// Path and query, starting with `/`.
    pub path: String,
    pub content_type: Option<String>,
    pub accept: Option<String>,
    pub body: Vec<u8>,
}

/// Joins the configured address and a path, refusing anything but an allowed route on that
/// same address. `base` is the canonical address from `settings::normalize_server_url`.
pub fn build_url(base: &str, path: &str) -> Result<String, ApiError> {
    let bad = |why: &str| ApiError::BadRequest(why.to_string());
    if !path.starts_with('/') || path.starts_with("//") || path.contains('\\') {
        return Err(bad("the path must start with a single /"));
    }
    if path.chars().any(|c| c.is_control() || c == ' ') {
        return Err(bad("the path has characters a URL cannot carry"));
    }
    let route = path.split(['?', '#']).next().unwrap_or(path);
    if route
        .split('/')
        .any(|segment| segment == ".." || segment == ".")
    {
        return Err(bad("the path may not climb out of its folder"));
    }
    if !ALLOWED_PREFIXES.iter().any(|p| route.starts_with(p)) {
        return Err(bad("the Scanner may only call the Mining routes"));
    }
    if path.contains('#') {
        return Err(bad("the path may not carry a fragment"));
    }
    let url = format!("{}{}", base.trim_end_matches('/'), path);
    // The joined URL must still be on the configured address.
    let parsed_base =
        reqwest::Url::parse(base).map_err(|_| bad("the server address is invalid"))?;
    let parsed = reqwest::Url::parse(&url).map_err(|_| bad("the path is not valid"))?;
    if parsed.origin() != parsed_base.origin() {
        return Err(bad("the path leaves the server"));
    }
    Ok(url)
}

/// Whether the webview may use this HTTP method. The Scanner reads and posts.
pub fn parse_method(method: &str) -> Result<reqwest::Method, ApiError> {
    match method.to_ascii_uppercase().as_str() {
        "GET" => Ok(reqwest::Method::GET),
        "POST" => Ok(reqwest::Method::POST),
        other => Err(ApiError::BadRequest(format!(
            "the method {other} is not allowed"
        ))),
    }
}

/// Packs a response for the trip back to the webview.
pub fn encode_response(status: u16, content_type: Option<&str>, body: &[u8]) -> Vec<u8> {
    let head = serde_json::json!({ "status": status, "contentType": content_type });
    let head = head.to_string().into_bytes();
    let mut out = Vec::with_capacity(4 + head.len() + body.len());
    out.extend_from_slice(&(head.len() as u32).to_be_bytes());
    out.extend_from_slice(&head);
    out.extend_from_slice(body);
    out
}

/// The shared HTTP client: Windows' own TLS stack (so a certificate the Learner trusts in
/// Windows is trusted here, like the Android app in ADR 0013), no redirects (a redirect would
/// carry the token to wherever it points), sensible timeouts.
pub fn build_client() -> reqwest::Client {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60))
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("vjt-scanner/", env!("CARGO_PKG_VERSION")))
        .build()
        .expect("the HTTP client settings are valid")
}

/// Sends one request and returns the packed response.
pub async fn send(
    client: &reqwest::Client,
    base: &str,
    token: &str,
    request: ApiRequest,
) -> Result<Vec<u8>, ApiError> {
    let url = build_url(base, &request.path)?;
    let mut builder = client.request(request.method, url).bearer_auth(token);
    if let Some(content_type) = request.content_type {
        builder = builder.header(reqwest::header::CONTENT_TYPE, content_type);
    }
    if let Some(accept) = request.accept {
        builder = builder.header(reqwest::header::ACCEPT, accept);
    }
    if !request.body.is_empty() {
        builder = builder.body(request.body);
    }
    let response = builder
        .send()
        .await
        .map_err(|e| ApiError::Network(describe(&e)))?;
    let status = response.status().as_u16();
    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(str::to_string);
    let body = response
        .bytes()
        .await
        .map_err(|e| ApiError::Network(describe(&e)))?;
    Ok(encode_response(status, content_type.as_deref(), &body))
}

/// A short reason for a failed request. It never includes the URL's query or the token.
fn describe(e: &reqwest::Error) -> String {
    if e.is_timeout() {
        "timed out".to_string()
    } else if e.is_connect() {
        "could not connect".to_string()
    } else if e.is_redirect() {
        "redirected".to_string()
    } else {
        "the connection failed".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::mpsc;

    const BASE: &str = "http://192.168.1.20:8080";

    #[test]
    fn mining_routes_join_the_configured_address() {
        assert_eq!(
            build_url(BASE, "/mining/ocr").unwrap(),
            "http://192.168.1.20:8080/mining/ocr"
        );
        assert_eq!(
            build_url("https://vjt.example.com/sub", "/mining/sources?limit=5").unwrap(),
            "https://vjt.example.com/sub/mining/sources?limit=5"
        );
        assert!(build_url(BASE, "/health").is_ok());
    }

    #[test]
    fn other_routes_and_odd_paths_are_refused() {
        for path in [
            "/me",
            "/device-tokens",
            "/ai-providers",
            "mining/ocr",
            "//evil.example.com/mining/ocr",
            "/mining/../me",
            "/mining/./x",
            "/mining/ocr#frag",
            "/mining\\ocr",
            "/mining/o cr",
            "/mining/ocr\n",
            "",
            "http://evil.example.com/mining/ocr",
        ] {
            assert!(
                matches!(build_url(BASE, path), Err(ApiError::BadRequest(_))),
                "{path:?} should be refused"
            );
        }
    }

    #[test]
    fn a_path_cannot_change_the_host() {
        // "@" in the path stays in the path; the origin is unchanged.
        let url = build_url(BASE, "/mining/x@evil.example.com").unwrap();
        assert_eq!(
            reqwest::Url::parse(&url).unwrap().host_str(),
            Some("192.168.1.20")
        );
    }

    #[test]
    fn only_get_and_post_are_carried() {
        assert_eq!(parse_method("get").unwrap(), reqwest::Method::GET);
        assert_eq!(parse_method("POST").unwrap(), reqwest::Method::POST);
        assert!(parse_method("DELETE").is_err());
        assert!(parse_method("PATCH").is_err());
    }

    #[test]
    fn a_response_is_packed_with_its_length_prefix() {
        let packed = encode_response(
            409,
            Some("application/json"),
            b"{\"code\":\"ocr_not_assigned\"}",
        );
        let head_len = u32::from_be_bytes(packed[0..4].try_into().unwrap()) as usize;
        let head: serde_json::Value = serde_json::from_slice(&packed[4..4 + head_len]).unwrap();
        assert_eq!(
            head,
            serde_json::json!({ "status": 409, "contentType": "application/json" })
        );
        assert_eq!(&packed[4 + head_len..], b"{\"code\":\"ocr_not_assigned\"}");
    }

    #[test]
    fn a_response_without_a_content_type_says_null() {
        let packed = encode_response(204, None, b"");
        let head_len = u32::from_be_bytes(packed[0..4].try_into().unwrap()) as usize;
        let head: serde_json::Value = serde_json::from_slice(&packed[4..]).unwrap();
        assert_eq!(head_len, packed.len() - 4);
        assert_eq!(head["contentType"], serde_json::Value::Null);
    }

    #[test]
    fn errors_serialise_with_a_kind() {
        assert_eq!(
            serde_json::to_value(ApiError::NoToken).unwrap(),
            serde_json::json!({ "kind": "noToken" })
        );
        assert_eq!(
            serde_json::to_value(ApiError::Network("timed out".into())).unwrap(),
            serde_json::json!({ "kind": "network", "message": "timed out" })
        );
    }

    /// A one-shot server: answers the first request with `reply` and sends what it read to `tx`.
    fn one_shot_server(reply: &'static str) -> (String, mpsc::Receiver<String>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buf = vec![0u8; 8192];
            let mut seen = Vec::new();
            loop {
                let n = stream.read(&mut buf).unwrap();
                seen.extend_from_slice(&buf[..n]);
                let text = String::from_utf8_lossy(&seen).to_string();
                if let Some(split) = text.find("\r\n\r\n") {
                    let length: usize = text[..split]
                        .lines()
                        .find_map(|l| {
                            l.to_ascii_lowercase()
                                .strip_prefix("content-length:")
                                .map(|v| v.trim().parse().unwrap())
                        })
                        .unwrap_or(0);
                    if seen.len() >= split + 4 + length {
                        break;
                    }
                }
                if n == 0 {
                    break;
                }
            }
            tx.send(String::from_utf8_lossy(&seen).to_string()).unwrap();
            stream.write_all(reply.as_bytes()).unwrap();
        });
        (format!("http://{addr}"), rx)
    }

    #[test]
    fn a_request_carries_the_token_and_the_body_and_returns_the_status() {
        let (base, seen) = one_shot_server(
            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 13\r\nConnection: close\r\n\r\n{\"text\":\"hi\"}",
        );
        let client = build_client();
        let request = ApiRequest {
            method: reqwest::Method::POST,
            path: "/mining/ocr".into(),
            content_type: Some("multipart/form-data; boundary=x".into()),
            accept: Some("application/json".into()),
            body: b"payload".to_vec(),
        };
        let packed =
            tauri::async_runtime::block_on(send(&client, &base, "tok-123", request)).unwrap();

        let head_len = u32::from_be_bytes(packed[0..4].try_into().unwrap()) as usize;
        let head: serde_json::Value = serde_json::from_slice(&packed[4..4 + head_len]).unwrap();
        assert_eq!(head["status"], 200);
        assert_eq!(&packed[4 + head_len..], b"{\"text\":\"hi\"}");

        let wire = seen.recv().unwrap().to_ascii_lowercase();
        assert!(wire.starts_with("post /mining/ocr http/1.1"), "{wire}");
        assert!(wire.contains("authorization: bearer tok-123"), "{wire}");
        assert!(
            wire.contains("content-type: multipart/form-data; boundary=x"),
            "{wire}"
        );
        assert!(wire.ends_with("payload"), "{wire}");
    }

    #[test]
    fn a_redirect_is_returned_not_followed() {
        let (base, _seen) = one_shot_server(
            "HTTP/1.1 302 Found\r\nLocation: http://elsewhere.invalid/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
        let request = ApiRequest {
            method: reqwest::Method::GET,
            path: "/mining/sources".into(),
            content_type: None,
            accept: None,
            body: Vec::new(),
        };
        let packed =
            tauri::async_runtime::block_on(send(&build_client(), &base, "t", request)).unwrap();
        let head_len = u32::from_be_bytes(packed[0..4].try_into().unwrap()) as usize;
        let head: serde_json::Value = serde_json::from_slice(&packed[4..4 + head_len]).unwrap();
        assert_eq!(head["status"], 302);
    }

    #[test]
    fn an_unreachable_server_is_a_network_error() {
        // Nothing listens on port 1.
        let request = ApiRequest {
            method: reqwest::Method::GET,
            path: "/mining/sources".into(),
            content_type: None,
            accept: None,
            body: Vec::new(),
        };
        let err = tauri::async_runtime::block_on(send(
            &build_client(),
            "http://127.0.0.1:1",
            "t",
            request,
        ))
        .unwrap_err();
        assert!(matches!(err, ApiError::Network(_)), "{err:?}");
    }
}
