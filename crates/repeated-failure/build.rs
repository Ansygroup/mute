fn main() {
    // Harmless for the plain rlib and cdylib builds: it only sets the linker arguments an addon
    // needs, and a build without the `node` feature links nothing against Node.
    napi_build::setup();
}
