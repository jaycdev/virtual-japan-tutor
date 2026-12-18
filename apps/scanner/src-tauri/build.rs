// Listing the commands here makes each one a permission (`allow-get-settings`, ...) that a
// capability must grant to a window; a command that is not listed is open to every window.
// A test in src/commands.rs checks this list against the commands and the invoke handler.
fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "get_settings",
            "save_settings",
            "api_request",
            "get_capture_view",
            "get_capture_image",
            "overlay_commit",
            "overlay_cancel",
            "open_settings",
            "hide_window",
            "set_tray_labels",
            "get_audio_state",
            "set_audio_paused",
            "list_audio_devices",
            "encode_voice_clip",
            "remember_source",
            "forget_source",
            "remember_study_list",
            "open_marumori_url",
        ]),
    ))
    .expect("failed to run the Tauri build script");
}
