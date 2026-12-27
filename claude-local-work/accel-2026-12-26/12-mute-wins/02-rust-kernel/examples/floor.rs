//! Physical RSS floor probe: an empty Rust program, no kernel, no work.
//! `floor hold` sleeps 3s so an external sampler can read its RSS.
fn main() {
    if std::env::args().nth(1).as_deref() == Some("hold") {
        std::thread::sleep(std::time::Duration::from_secs(3));
    }
}
