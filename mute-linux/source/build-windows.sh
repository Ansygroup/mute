#!/bin/sh
# Cross-build Mute.exe (x86_64-pc-windows-gnu) from Linux without mingw gcc:
# import libraries are generated with llvm-dlltool from build-support/*.def,
# plus a minimal CRT/unwind stub compiled with clang. Free tools only.
set -eu
cd "$(dirname "$0")"
export PATH="$HOME/.cargo/bin:$PATH"
LIBS="$(mktemp -d)"
trap 'rm -rf "$LIBS"' EXIT
for l in kernel32 ntdll ws2_32 synchronization msvcrt; do
  dll=$(awk '/^LIBRARY/{print $2}' "build-support/$l.def")
  llvm-dlltool -m i386:x86-64 -D "$dll" -d "build-support/$l.def" -l "$LIBS/lib$l.a"
done
for l in dbghelp gcc mingwex pthread user32 userenv; do
  llvm-ar rcs "$LIBS/lib$l.a"
done
clang --target=x86_64-pc-windows-gnu -O2 -c build-support/crt.c -o "$LIBS/crt.o"
clang --target=x86_64-pc-windows-gnu -O2 -c build-support/unwind.c -o "$LIBS/unwind.o"
llvm-ar rcs "$LIBS/libmingw32.a" "$LIBS/crt.o"
llvm-ar rcs "$LIBS/libgcc_eh.a" "$LIBS/unwind.o"
LLD=$(find "$HOME/.rustup" -name rust-lld -type f | head -1)
CARGO_TARGET_X86_64_PC_WINDOWS_GNU_LINKER="$LLD" \
RUSTFLAGS="-C link-arg=-L$LIBS -C link-arg=--error-limit=0" \
  cargo build --release --target x86_64-pc-windows-gnu
cp target/x86_64-pc-windows-gnu/release/Mute.exe ../Mute.exe
echo "Built ../Mute.exe"
