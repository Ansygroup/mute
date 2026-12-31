%global debug_package %{nil}
%global __strip /bin/true
%global __os_install_post %{nil}
%{!?mute_payload:%global mute_payload w19.zstdio}
%global _binary_payload %{mute_payload}
%global _build_id_links none

Name:           mute
Version:        %{mute_version}
Release:        1%{?dist}
Summary:        A personal agent that works across your connected apps
License:        Apache-2.0 AND LicenseRef-Electron-Chromium
URL:            https://github.com/Ansygroup/mute
AutoReqProv:    no
ExclusiveArch:  x86_64

Requires:       qemu-system-x86-core
Requires:       qemu-img
Requires:       openssh-clients
Requires:       libsecret
Requires:       gtk3
Requires:       nss
Requires:       alsa-lib
Requires:       libdrm
Requires:       mesa-libgbm
Requires:       libxkbcommon
Requires:       at-spi2-core
Requires:       libXScrnSaver
Requires:       libnotify
Requires:       xdg-utils
Recommends:     gnome-keyring

%description
Mute is a personal agent that works across your connected apps, a private
workspace and its own browser. It runs on your computer inside its own
virtual machine and asks before it acts on your behalf when your words
don't cover an action.

%prep

%build

%install
install -d %{buildroot}/usr/lib
cp -a %{mute_application} %{buildroot}/usr/lib/mute
install -Dm755 %{mute_rpm}/mute.sh %{buildroot}/usr/bin/mute
install -Dm644 %{mute_flatpak}/io.mute.mute.desktop %{buildroot}/usr/share/applications/io.mute.mute.desktop
install -Dm644 %{mute_flatpak}/io.mute.mute.metainfo.xml %{buildroot}/usr/share/metainfo/io.mute.mute.metainfo.xml
install -Dm644 %{mute_assets}/mute-macos.svg %{buildroot}/usr/share/icons/hicolor/scalable/apps/io.mute.mute.svg
chmod -R go-w %{buildroot}/usr/lib/mute
chmod 755 %{buildroot}/usr/lib/mute
chmod 4755 %{buildroot}/usr/lib/mute/chrome-sandbox

%files
/usr/bin/mute
/usr/lib/mute
/usr/share/applications/io.mute.mute.desktop
/usr/share/metainfo/io.mute.mute.metainfo.xml
/usr/share/icons/hicolor/scalable/apps/io.mute.mute.svg
