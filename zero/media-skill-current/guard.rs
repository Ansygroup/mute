// Rust guard: owns permissions for the media skill. Default deny.
pub enum Decision { Allow, Confirm, Deny }
pub fn guard(route: &str, licensed: bool, own: bool, confirmed: bool, drm: bool, private: bool, cookies: bool) -> Decision {
    if drm || private { return Decision::Deny; }
    if cookies && !confirmed { return Decision::Deny; }
    match route {
        "licensed_audio_only" | "licensed_video" => {
            if !licensed && !own { return Decision::Deny; }
            if route == "licensed_video" && !confirmed { return Decision::Confirm; }
            Decision::Allow
        }
        "metadata_then_subtitles" | "subtitles_only" | "metadata" => Decision::Allow,
        _ => Decision::Deny,
    }
}
