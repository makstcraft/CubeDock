; CubeDock installer and uninstaller hooks (included by Tauri's standard NSIS template).
;
; Rules:
; - Never force-end CubeDock or a Minecraft server. Before files are replaced or removed, a running
;   CubeDock is asked to save and stop every server ("--quit-safely"). It closes only when every
;   server confirmed saving. If it stays open, the user can Retry or Cancel; Cancel stops the
;   installer or uninstaller without changing anything. In silent or passive runs (app updates)
;   nobody can be asked, so it cancels instead.
; - Servers, worlds and backups are never deleted. They live in %USERPROFILE%\ServerInstance (or a
;   folder the user chose) and app settings in %LOCALAPPDATA%\ServerInstance. Tauri's
;   "Delete the application data" box only removes $APPDATA\${BUNDLEID} and $LOCALAPPDATA\${BUNDLEID}
;   (WebView cache), so it never reaches them.
; - Each step is written to %TEMP%\CubeDock-install.log or CubeDock-uninstall.log.

!macro CD_LOG text
  Push $9
  !ifdef __UNINSTALL__
    FileOpen $9 "$TEMP\CubeDock-uninstall.log" a
  !else
    FileOpen $9 "$TEMP\CubeDock-install.log" a
  !endif
  ${If} $9 != ""
    FileSeek $9 0 END
    FileWrite $9 "${text}$\r$\n"
    FileClose $9
  ${EndIf}
  Pop $9
!macroend
!define CdLog "!insertmacro CD_LOG"

; Ask a running CubeDock to save and stop its servers and close. Aborts if it doesn't close.
; Waits up to 5 minutes per try: each server gets up to 2 minutes to save and 2 to exit.
!macro CD_STOP_APP
  !define CdID ${__LINE__}
  Push $0
  Push $1
  Push $2
  Push $3
  ${Do}
    nsis_tauri_utils::FindProcess "${MAINBINARYNAME}.exe"
    Pop $0
    ${If} $0 <> 0
      ${CdLog} "CubeDock is not running"
      ${ExitDo}
    ${EndIf}
    ; CubeDock writes this file if it can't stop every server, so we don't wait for nothing.
    Delete "$TEMP\CubeDock-quit-safely.txt"
    StrCpy $2 ""
    ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      ${CdLog} "CubeDock is running: asking it to save and stop servers, then close"
      ; Exec, not ExecWait: the new copy only passes the request on and exits at once.
      Exec '"$INSTDIR\${MAINBINARYNAME}.exe" --quit-safely'
    ${Else}
      ${CdLog} "CubeDock is running from another folder: asking the user to close it"
    ${EndIf}
    StrCpy $1 0
    ${Do}
      Sleep 500
      IntOp $1 $1 + 500
      nsis_tauri_utils::FindProcess "${MAINBINARYNAME}.exe"
      Pop $0
      ${If} $0 <> 0
      ${OrIf} $1 >= 300000
        ${ExitDo}
      ${EndIf}
      ${If} ${FileExists} "$TEMP\CubeDock-quit-safely.txt"
        FileOpen $3 "$TEMP\CubeDock-quit-safely.txt" r
        FileRead $3 $2
        FileClose $3
        Delete "$TEMP\CubeDock-quit-safely.txt"
        ${ExitDo}
      ${EndIf}
    ${Loop}
    ${If} $0 <> 0
      ${CdLog} "CubeDock closed after $1 ms"
      ${ExitDo}
    ${EndIf}
    ${CdLog} "CubeDock is still open after $1 ms. Reason: $2"
    ${If} ${Silent}
    ${OrIf} $PassiveMode = 1
      ${CdLog} "no window to ask in (silent or passive): cancelling"
      SetErrorLevel 2
      Pop $3
      Pop $2
      Pop $1
      Pop $0
      Abort "CubeDock is still running because a server could not be stopped safely. Nothing was changed."
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "CubeDock is still open because a Minecraft server could not be stopped safely.$\r$\n$\r$\n$2$\r$\n$\r$\nIn CubeDock, stop your servers (or wait until they finish starting or saving), close CubeDock, then click Retry.$\r$\n$\r$\nCancel leaves everything as it is." IDRETRY cd_retry_${CdID}
    ${CdLog} "user cancelled"
    SetErrorLevel 2
    Pop $3
    Pop $2
    Pop $1
    Pop $0
    Abort "Cancelled. CubeDock and your servers were not changed."
    cd_retry_${CdID}:
    ${CdLog} "user chose Retry"
  ${Loop}
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  !undef CdID
!macroend

!macro CD_LOG_START what
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuild"
  ${CdLog} ""
  ${CdLog} "=== ${what} ${PRODUCTNAME} ${VERSION}, Windows build $0, folder $INSTDIR ==="
  ${CdLog} "command line: $CMDLINE"
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro CD_LOG_START "install"
  ; Windows 10 is build 10240 and later. Older Windows can't run CubeDock or WebView2.
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuild"
  ${If} $0 < 10240
    ${CdLog} "Windows too old: build $0"
    Abort "CubeDock needs Windows 10 or Windows 11."
  ${EndIf}
  !insertmacro CD_STOP_APP
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${CdLog} "install finished"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CD_LOG_START "uninstall"
  !insertmacro CD_STOP_APP
  ; CubeDock makes no Windows startup entry, firewall rule or scheduled task in this version,
  ; so there is nothing else to undo.
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${CdLog} "uninstall finished. Kept: servers, worlds and backups (%USERPROFILE%\ServerInstance or your chosen folder) and settings (%LOCALAPPDATA%\ServerInstance)."
!macroend
