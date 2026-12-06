// The native ONNX runtime is not a dependency of this package on purpose: it is
// 288 MB, only a local voice needs it, and WebAssembly already speaks without it.
// The version is written once here, and both the CI install step and the install
// Smoke test read it from here.
export const NATIVE_RUNTIME_VERSION = '1.30.0';
