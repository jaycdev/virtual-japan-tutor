# The Scanner is a thin Tauri app, and OCR runs on the server through an AI Provider

The Scanner (`apps/scanner`) is a Tauri 2 app for Windows. Its Rust side does only what has to happen on the Learner's PC: global hotkeys, the box-drawing overlay, capturing the window (Windows Graphics Capture), and a rolling 30-second buffer of system audio (WASAPI loopback). Its picker window is React and reuses `@vjt/api-client`, `@vjt/core` and `@vjt/design`, including the core string table (ADR 0015).

Everything else happens on the server, as [ADR 0001](0001-go-server-owns-domain-logic.md) asks:

- **Reading the sentence (OCR)** goes through a new `ocr` AI Provider Task. The server sends the box the Learner drew to an OpenAI-compatible chat endpoint that accepts images, and asks for the Japanese text only. Like `speech`, `ocr` is never assigned by default.
- **Splitting the sentence into words** uses the server's existing tokenizer and dictionary linking, so the picker shows the same clickable words as a Story.
- **Saving, merging, translating** and the **Study List add** ([ADR 0018](0018-add-mined-words-to-a-marumori-study-list-on-request.md)) are server endpoints.

When no `ocr` provider is assigned, or the call fails, the picker opens with an empty text box. The Learner types the sentence and the rest works unchanged.

The Scanner is built in GitHub Actions and attached to each release, as the APK is ([ADR 0012](0012-android-apk-built-in-github-actions.md)). The installer is unsigned for now.

## Why

- **OCR on the server:** a vision model reads stylised game fonts and vertical text far better than Windows' built-in OCR. It also keeps the Scanner free of a Python and model bundle. A self-hosted vision model (for example Qwen2.5-VL on Ollama) keeps Snapshots on the Learner's machine. The cost is 1–3 s per capture, which the Learner spends picking words anyway.
- **Tauri:** the picker is mostly UI that already exists in the web app. Tauri reuses it and the generated API client at an installer size of about 10 MB, and Rust has mature crates for Windows capture and loopback audio.

## Considered Options

- **Windows' built-in OCR (`Windows.Media.Ocr`).** Rejected: instant and free, but poor on stylised and vertical text, and it needs the Japanese language pack.
- **A local manga-ocr or owocr sidecar.** Rejected: excellent results, but a Python runtime and a model of about 400 MB in the installer.
- **.NET (WPF or WinUI).** Rejected: the best Windows API access, but a third language in the repo and no reuse of the TypeScript UI or API client.
- **Electron.** Rejected: the same reuse as Tauri at about 150 MB, and system audio capture is awkward.
- **Go with Wails.** Rejected: matches the server's language, but its Windows capture and audio libraries are less mature.

## Consequences

- Exclusive-fullscreen games may not be capturable. The README says so instead of working around it.
- Windows SmartScreen warns on first install until the installer is signed. The README explains how to continue. Auto-update needs its own signing key and is a later change.
- The Scanner is Windows only. Linux and macOS would need their own capture and audio code, and are out of scope.
- The OCR prompt and model choice decide quality. The Learner can always correct the text before saving, and editing it sends it back through the tokenizer.
