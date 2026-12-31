Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
Name "Mute"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Mute"
InstallDirRegKey HKCU "Software\Mute" "InstallDir"
RequestExecutionLevel user
SetCompressor /SOLID zlib
!ifdef SIGNER
  !uninstfinalize '"${NODE}" "${SIGNER}" "%1"' = 0
!endif
ShowInstDetails hide
AutoCloseWindow true
!define MUI_ICON "${ICON}"
!define MUI_UNICON "${ICON}"
!define MUI_ABORTWARNING
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE CheckInstallDirectory
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${IsNativeAMD64}
    MessageBox MB_ICONSTOP "Sorry, Mute requires Windows 11 on an Intel or AMD x64 computer. Windows on Arm is not supported." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  ReadRegStr $0 HKLM "Software\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
  ${If} $0 < 22000
    MessageBox MB_ICONSTOP "Sorry, Mute requires Windows 11 or later." /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
FunctionEnd

Function .onInstSuccess
  IfSilent installed
  Exec '"$INSTDIR\mute.exe"'
  installed:
FunctionEnd

Function CheckInstallDirectory
  IfFileExists "$INSTDIR\.mute-installation" directory_ready
  FindFirst $0 $1 "$INSTDIR\*"
  directory_next:
    StrCmp $1 "" directory_empty
    StrCmp $1 "." directory_continue
    StrCmp $1 ".." directory_continue
    FindClose $0
    MessageBox MB_ICONSTOP "Choose an empty folder for Mute. The selected folder contains other files." /SD IDOK
    SetErrorLevel 1
    Abort
  directory_continue:
    FindNext $0 $1
    Goto directory_next
  directory_empty:
    FindClose $0
  directory_ready:
    SetErrorLevel 0
    ClearErrors
FunctionEnd

!macro CLOSE_NOD UN
Function ${UN}CloseMute
  IfFileExists "$INSTDIR\mute.exe" 0 nod_closed
  StrCpy $1 0
  nod_check:
    ClearErrors
    FileOpen $0 "$INSTDIR\mute.exe" a
    IfErrors nod_running
    FileClose $0
    Goto nod_closed
  nod_running:
    IntCmp $1 0 0 nod_wait nod_wait
    MessageBox MB_OKCANCEL|MB_ICONINFORMATION "Mute is still running. Select OK to quit Mute and continue." /SD IDOK IDOK nod_quit
    SetErrorLevel 1
    Abort
  nod_quit:
    DetailPrint "Waiting for Mute to quit..."
    Exec '"$INSTDIR\mute.exe" --quit'
  nod_wait:
    IntOp $1 $1 + 1
    IntCmp $1 240 nod_stuck 0 nod_stuck
    Sleep 500
    Goto nod_check
  nod_stuck:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Mute is still running. Select its icon at the right of the taskbar, choose Quit Mute, then select Retry." /SD IDCANCEL IDRETRY nod_retry
    SetErrorLevel 1
    Abort
  nod_retry:
    StrCpy $1 1
    Goto nod_check
  nod_closed:
  System::Call 'Kernel32::SetEnvironmentVariable(t "MUTE_INSTALL_DIR", t "$INSTDIR")i'
  nsExec::Exec `"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter 'Name=''postgres.exe''' | Where-Object { $$_.ExecutablePath -and $$_.ExecutablePath.StartsWith($$env:MUTE_INSTALL_DIR + '\', 'OrdinalIgnoreCase') } | ForEach-Object { Stop-Process -Id $$_.ProcessId -Force -ErrorAction SilentlyContinue }"`
  Pop $0
  ClearErrors
FunctionEnd
!macroend
!insertmacro CLOSE_NOD ""
!insertmacro CLOSE_NOD "un."

Section "Mute"
  Call CheckInstallDirectory
  Call CloseMute
  SetShellVarContext current
  SetOutPath "$INSTDIR"
  FileOpen $0 "$INSTDIR\.mute-installation" w
  FileWrite $0 "mute-win32-x64"
  FileClose $0
  IfErrors 0 directory_marked
    SetErrorLevel 1
    Abort
  directory_marked:
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  RMDir /r "$INSTDIR\previous-resources"
  IfFileExists "$INSTDIR\resources\*.*" 0 resources_moved
    ClearErrors
    Rename "$INSTDIR\resources" "$INSTDIR\previous-resources"
    IfErrors 0 resources_moved
      MessageBox MB_ICONSTOP "Mute could not replace the files of its previous version. Close any program that has files open in the Mute folder, then run this installer again." /SD IDOK
      SetErrorLevel 1
      Abort
  resources_moved:
  File /r "${APP_DIR}\*"
  Rename "$INSTDIR\previous-resources\engine\windows-runtime\guest.tar.gz" "$INSTDIR\resources\engine\windows-runtime\guest.tar.gz"
  RMDir /r "$INSTDIR\previous-resources"
  StrCpy $R0 "$EXEDIR\mute-Runtime-win32-x64.tar.gz"
  IfFileExists "$EXEDIR\mute-Runtime-win32-x64.tar.gz" runtime_pack_ready 0
  IfFileExists "$EXEDIR\mute-Runtime-win32-x64.tar.gz.part2" 0 runtime_pack_missing
    DetailPrint "Joining the runtime parts..."
    nsExec::ExecToLog 'cmd /c copy /b "$EXEDIR\mute-Runtime-win32-x64.tar.gz.part1"+"$EXEDIR\mute-Runtime-win32-x64.tar.gz.part2" "$TEMP\mute-runtime.tar.gz"'
    Pop $0
    StrCmp $0 "0" 0 runtime_join_failed
    StrCpy $R0 "$TEMP\mute-runtime.tar.gz"
    Goto runtime_pack_ready
  runtime_join_failed:
    MessageBox MB_ICONSTOP "Mute could not join the runtime parts. Download both part1 and part2 next to the installer, then run it again." /SD IDOK
    SetErrorLevel 1
    Abort
  # Neither the whole pack nor its second part is beside the installer. Until this label existed
  # that case fell through to runtime_pack_ready with the register pointing at a file that was
  # never there, jumped past the copy, and finished with exit 0 and no runtime on the machine:
  # a successful-looking install whose app fails at its first task. The two failures above and
  # below already had a message and an abort; this is the third case, and it is the one a person
  # reaches by running the installer on its own.
  runtime_pack_missing:
    MessageBox MB_ICONSTOP "Mute could not find its runtime. The runtime sits beside the installer in two files: download mute-Runtime-win32-x64.tar.gz.part1 and mute-Runtime-win32-x64.tar.gz.part2 into the same folder as the installer, then run it again." /SD IDOK
    SetErrorLevel 1
    Abort
  runtime_pack_ready:
  IfFileExists "$R0" 0 runtime_copied
    ClearErrors
    CopyFiles /SILENT "$R0" "$INSTDIR\resources\engine\windows-runtime\guest.tar.gz"
    IfErrors 0 runtime_copied
      MessageBox MB_ICONSTOP "Mute could not copy its runtime. Check free disk space, then run this installer again." /SD IDOK
      SetErrorLevel 1
      Abort
  runtime_copied:
  CreateDirectory "$SMPROGRAMS\Mute"
  CreateShortcut "$SMPROGRAMS\Mute\Mute.lnk" "$INSTDIR\mute.exe"
  CreateShortcut "$SMPROGRAMS\Mute\Uninstall.lnk" "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\Mute.lnk" "$INSTDIR\mute.exe"
  WriteRegStr HKCU "Software\Mute" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mute" "DisplayName" "Mute"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mute" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mute" "Publisher" "Ansy Group"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mute" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mute" "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mute" "NoRepair" 1
  ; Builds before this one registered themselves under the old key name.
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod"
SectionEnd

Section "Uninstall"
  Call un.CloseMute
  SetShellVarContext current
  Delete "$DESKTOP\Mute.lnk"
  Delete "$SMPROGRAMS\Mute\Mute.lnk"
  Delete "$SMPROGRAMS\Mute\Uninstall.lnk"
  RMDir "$SMPROGRAMS\Mute"
  IfFileExists "$INSTDIR\.mute-installation" 0 files_removed
    RMDir /r "$INSTDIR"
  files_removed:
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Mute"
  ; Builds before this one registered themselves under the old key name.
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\nod"
  DeleteRegKey HKCU "Software\Mute"
SectionEnd
