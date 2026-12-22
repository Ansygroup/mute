#!/bin/sh
set -eu
PATH=/usr/bin:/bin:/usr/sbin:/sbin
export PATH
umask 077

# This installer serves this repository and nothing else. Mute publishes Windows builds and has no
# macOS build yet, so the lookup below fails closed with a plain message instead of reaching for an
# upstream build.
#
# FIRST-RELEASE TASK: the expected signing identity is the certificate hash in signing.txt beside
# This script. It is empty until the release that first publishes a signed Mute build, and while it
# Is empty the installer refuses instead of trusting any signature. Fill it in that release.
releases='https://github.com/Ansygroup/mute/releases'
installer_directory=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
certificate=$(tr -d '[:space:]' < "$installer_directory/signing.txt" 2>/dev/null || true)
temporary=''
mounted=false
installed=false
locked=false

fail() {
  printf 'Mute: %s\n' "$1" >&2
  exit 1
}

cleanup() {
  result=$?
  trap - EXIT HUP INT TERM
  if [ "$mounted" = true ] && ! hdiutil detach "$temporary/mount" -quiet >/dev/null 2>&1; then
    printf 'The disk image is still mounted at %s/mount. Eject it in Finder before removing this temporary folder.\n' "$temporary" >&2
    temporary=''
  fi
  if [ -n "$temporary" ] && [ -d "$temporary/Previous.app" ] && [ "$installed" = false ]; then
    if [ ! -e "$target" ] && [ ! -L "$target" ] && mv "$temporary/Previous.app" "$target"; then
      printf 'Your previous Mute app was restored.\n' >&2
    else
      printf 'Your previous Mute app is preserved at %s/Previous.app\n' "$temporary" >&2
      temporary=''
    fi
  fi
  if [ -n "$temporary" ]; then rm -rf "$temporary"; fi
  if [ "$locked" = true ]; then rmdir "$applications/.nod-install-lock"; fi
  exit "$result"
}

field() {
  plutil -extract "$2" raw -expect "$3" -o - "$1" 2>/dev/null || fail 'Release metadata is invalid.'
}

download() {
  curl -q --proto '=https' --proto-redir '=https' --tlsv1.2 --fail --silent --show-error \
    --location --max-redirs 3 --connect-timeout 20 --max-time 1800 \
    --max-filesize "$3" --output "$2" "$1" || fail 'Download failed. Run the installer again to retry.'
}

hash() {
  shasum -a 256 "$1" | awk '{print $1}'
}

check_stopped() {
  if pgrep -x nod >/dev/null 2>&1; then fail 'Quit Mute, then run the installer again.'; fi
}

stop_updater() {
  update_job="gui/$(id -u)/dev.mute.desktop.ShipIt"
  if launchctl print "$update_job" >/dev/null 2>&1; then
    launchctl bootout "$update_job" >/dev/null 2>&1 || fail 'The previous Mute updater could not be stopped. Your app was kept.'
  fi
  if launchctl print "$update_job" >/dev/null 2>&1; then
    fail 'The previous Mute updater is still running. Your app was kept.'
  fi
}

valid_version() {
  printf '%s\n' "$1" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$'
}

newer_than() {
  awk -v left="$1" -v right="$2" '
    function cmp(a,b,numeric) {
      if (("x" a)==("x" b)) return 0
      if (numeric && length(a)!=length(b)) return length(a)>length(b)?1:-1
      return ("x" a)>("x" b)?1:-1
    }
    BEGIN {
      split(left,a,"-"); split(right,b,"-"); split(a[1],aa,"."); split(b[1],bb,".")
      for(i=1;i<=3;i++) { c=cmp(aa[i],bb[i],1); if(c) exit c>0?0:1 }
      sub(/^[^-]*-?/,"",left); sub(/^[^-]*-?/,"",right)
      if(left=="" || right=="") exit left==""&&right!=""?0:1
      n=split(left,aa,"."); m=split(right,bb,".")
      for(i=1;i<=n&&i<=m;i++) {
        an=aa[i]~/^[0-9]+$/; bn=bb[i]~/^[0-9]+$/
        c=an!=bn?(an?-1:1):cmp(aa[i],bb[i],an); if(c) exit c>0?0:1
      }
      exit n>m?0:1
    }'
}

check_signature() {
  codesign --verify --deep --strict "$1" >/dev/null 2>&1 || fail 'The Mute signature is invalid.'
  codesign -d --extract-certificates="$temporary/certificate" "$1" >/dev/null 2>&1 || fail 'The Mute signing certificate is missing.'
  [ -f "$temporary/certificate0" ] && [ "$(hash "$temporary/certificate0")" = "$certificate" ] || fail 'The Mute signing identity does not match.'
  rm -f "$temporary/certificate0"
}

check_app() {
  candidate=$1
  [ -d "$candidate" ] && [ ! -L "$candidate" ] || fail 'The disk image does not contain a Mute app.'
  check_signature "$candidate"
  info="$candidate/Contents/Info.plist"
  package="$candidate/Contents/Resources/app/package.json"
  [ -f "$info" ] && [ ! -L "$info" ] && [ -f "$package" ] && [ ! -L "$package" ] || fail 'The Mute app metadata is invalid.'
  [ "$(field "$info" CFBundleIdentifier string)" = 'dev.mute.desktop' ] || fail 'The downloaded app is not Mute.'
  [ "$(field "$info" CFBundleShortVersionString string)" = "$version" ] || fail 'The Mute app version does not match the release.'
  [ "$(field "$info" LSMinimumSystemVersion string)" = "$minimum" ] || fail 'The Mute system requirement does not match the release.'
  [ "$(field "$package" version string)" = "$version" ] || fail 'The Mute package version does not match the release.'
  [ "$(field "$package" muteBuild.source string)" = "$source" ] || fail 'The Mute app source does not match the release.'
  [ "$(field "$package" muteBuild.modified bool)" = false ] || fail 'The Mute app was not built from a clean release.'
  if [ -n "$update_source" ]; then
    [ "$(field "$package" muteBuild.updateSourceUrl string)" = "$update_source" ] || fail 'The Mute update service does not match.'
  elif plutil -extract muteBuild.updateSourceUrl raw -o - "$package" >/dev/null 2>&1; then
    fail 'The Mute update service does not match.'
  fi
  file -b "$candidate/Contents/MacOS/nod" | grep -q "Mach-O 64-bit executable $machine_arch" || fail 'The Mute app architecture does not match this Mac.'
}

[ "$#" -eq 0 ] || fail 'This installer takes no arguments and installs to /Applications/Mute.app.'
[ "$(uname -s)" = Darwin ] || fail 'Mute requires macOS 14 or later.'
case "$(uname -m)" in
  arm64) arch=arm64; machine_arch=arm64; manifest_name='release.json' ;;
  x86_64) arch=x64; machine_arch=x86_64; manifest_name='release-darwin-x64.json' ;;
  *) fail 'This Mac architecture is unsupported.' ;;
esac
[ "$(id -u)" -ne 0 ] || fail 'Run this installer as your normal user, without sudo.'
os_version=$(sw_vers -productVersion)
os_major=${os_version%%.*}
case "$os_major" in ''|*[!0-9]*) fail 'Could not read the macOS version.' ;; esac
[ "$os_major" -ge 14 ] || fail 'Mute requires macOS 14 or later.'
applications='/Applications'
target="$applications/Mute.app"
if [ ! -e "$target" ] && [ ! -L "$target" ] && { [ -e "$applications/mute.app" ] || [ -L "$applications/mute.app" ]; }; then
  target="$applications/mute.app"
fi
[ ! -L "$applications" ] && [ ! -L "$target" ] || fail 'The installation destination must not be a symbolic link.'
[ ! -e "$target" ] || [ -d "$target" ] || fail 'The installation destination is not an app directory.'
[ -d "$applications" ] && [ -w "$applications" ] && [ -x "$applications" ] || fail 'You need permission to install apps in /Applications. Use a macOS administrator account.'
[ ! -d "$target" ] || { [ -w "$target" ] && [ -x "$target" ]; } || fail 'You need permission to replace the installed Mute app. Ask its owner or your administrator.'
check_stopped
mkdir "$applications/.nod-install-lock" 2>/dev/null || fail 'Another installer is running. If it was interrupted, remove /Applications/.nod-install-lock and retry.'
locked=true
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
temporary=$(mktemp -d "$applications/.nod-install.XXXXXXXX")
stop_updater
current_version=''
current_identity=''
current_metadata=''
if [ -d "$target" ]; then
  [ "$(field "$target/Contents/Info.plist" CFBundleIdentifier string)" = 'dev.mute.desktop' ] || fail 'An unrelated app already occupies the installation path.'
  current_version=$(field "$target/Contents/Info.plist" CFBundleShortVersionString string)
  valid_version "$current_version" || fail 'The installed Mute version is invalid.'
  current_identity=$(stat -f '%d:%i' "$target")
  current_metadata=$(hash "$target/Contents/Info.plist")
fi

printf 'Finding the latest Mute release…\n'
status=$(curl -q --proto '=https' --tlsv1.2 --head --silent --show-error \
  --max-time 30 --max-redirs 0 --dump-header "$temporary/latest.headers" \
  --output /dev/null --write-out '%{http_code}' \
  "$releases/latest/download/$manifest_name") || fail 'The latest Mute release is unavailable.'
if [ "$status" = 404 ]; then
  fail 'Mute has no published macOS build yet, so there is nothing to install. Build it from source with the instructions in README.md.'
fi
[ "$status" = 302 ] || fail 'The latest Mute release is unavailable.'
redirect=$(awk 'tolower($1)=="location:" { sub(/\r$/, "", $2); print $2 }' "$temporary/latest.headers" | tail -n 1)
case "$redirect" in
  "$releases/download/mute-v"*"/$manifest_name") tag=${redirect#"$releases/download/"}; tag=${tag%"/$manifest_name"} ;;
  *) fail 'The latest Mute release tag is invalid.' ;;
esac
version=${tag#mute-v}
printf '%s\n' "$version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$' || fail 'The latest Mute release tag is invalid.'
download "$releases/download/$tag/$manifest_name" "$temporary/release.json" 2097152
manifest="$temporary/release.json"
[ "$(field "$manifest" version string)" = "$version" ] || fail 'The release version does not match its tag.'
if [ -n "$current_version" ] && newer_than "$current_version" "$version"; then fail 'A newer Mute version is already installed. Your app was kept.'; fi
disk_url="$releases/download/$tag/mute-$arch.dmg"
bytes=$(field "$manifest" disk.bytes integer)
digest=$(field "$manifest" disk.sha256 string)
printf '%s\n' "$bytes" | grep -Eq '^[1-9][0-9]{0,9}$' || fail 'The download size is invalid.'
[ "$bytes" -le 2147483648 ] || fail 'The download exceeds the installer limit.'
printf '%s\n' "$digest" | grep -Eq '^[a-f0-9]{64}$' || fail 'The download hash is invalid.'
[ "$(field "$manifest" platform string)" = "darwin-$arch" ] || fail 'The release platform is unsupported.'
[ "$(field "$manifest" disk.file string)" = "mute-$arch.dmg" ] || fail 'The release filename is invalid.'
update_source=''
if plutil -extract updateSourceUrl raw -o - "$manifest" >/dev/null 2>&1; then
  fail 'This release names an update service Mute does not have.'
fi
[ -n "$certificate" ] || fail 'Mute has no signing identity yet, so a download cannot be verified. Build it from source with the instructions in README.md.'
[ "$(field "$manifest" signing.certificateSha256 string)" = "$certificate" ] || fail 'The release signing identity does not match.'
source=$(field "$manifest" source string)
printf '%s\n' "$source" | grep -Eq '^[a-f0-9]{40}$' || fail 'The release source is invalid.'
minimum=$(field "$manifest" minimumSystemVersion string)
printf '%s\n' "$minimum" | grep -Eq '^[1-9][0-9]*\.[0-9]+(\.[0-9]+)?$' || fail 'The release system requirement is invalid.'
awk -v current="$os_version" -v required="$minimum" 'BEGIN { split(current,a,"."); split(required,b,"."); for(i=1;i<=3;i++){if(a[i]+0>b[i]+0)exit 0;if(a[i]+0<b[i]+0)exit 1} }' || fail "This Mute release requires macOS $minimum or later."

printf 'Downloading Mute %s…\n' "$version"
download "$disk_url" "$temporary/nod.dmg" "$bytes"
[ "$(stat -f %z "$temporary/nod.dmg")" = "$bytes" ] && [ "$(hash "$temporary/nod.dmg")" = "$digest" ] || fail 'The Mute download is incomplete or has the wrong hash.'
printf 'Verifying Mute…\n'
check_signature "$temporary/nod.dmg"
hdiutil verify "$temporary/nod.dmg" >/dev/null 2>&1 || fail 'The Mute disk image is damaged.'
mkdir "$temporary/mount"
hdiutil attach "$temporary/nod.dmg" -mountpoint "$temporary/mount" -readonly -nobrowse -noautoopen -quiet || fail 'The Mute disk image could not be opened.'
mounted=true
candidate="$temporary/mount/Mute.app"
check_app "$candidate"
ditto "$candidate" "$temporary/nod.app" || fail 'The Mute app could not be copied.'
check_app "$temporary/nod.app"
hdiutil detach "$temporary/mount" -quiet || fail 'The Mute disk image could not be closed.'
mounted=false
check_stopped
stop_updater
rm -rf "$HOME/Library/Caches/dev.mute.desktop.ShipIt" || fail 'The previous Mute update cache could not be removed. Your app was kept.'
[ ! -L "$target" ] || fail 'The installation destination changed during installation.'
if [ -e "$target" ]; then
  [ -d "$target" ] || fail 'The installation destination changed during installation.'
  [ -n "$current_identity" ] && [ "$(stat -f '%d:%i' "$target")" = "$current_identity" ] && [ "$(hash "$target/Contents/Info.plist")" = "$current_metadata" ] || fail 'Your Mute app changed during installation. Run the installer again.'
  mv "$target" "$temporary/Previous.app" || fail 'Your current Mute app could not be moved.'
elif [ -n "$current_identity" ]; then
  fail 'Your Mute app moved during installation. Run the installer again.'
fi
mv "$temporary/nod.app" "$target" || fail 'The new Mute app could not be installed.'
printf '\nMute %s is installed at %s\n' "$version" "$target"
printf 'Your keys, conversations and workspace are kept. Updates are available inside Mute.\n'
printf 'Opening Mute…\n'
open "$target" || fail 'Mute is installed, but could not open. Open Mute from Applications.'
installed=true
