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

; Before Tauri's own check (CheckIfAppIsRunning), ask Windows Restart Manager which programs use
; CubeDock.exe. Tauri's check aborts at once with "Insufficient permissions to close CubeDock" when
; any of them can't be closed by this installer (reason "permission denied"): seen on a Windows 11
; PC during an in-app update, cause unknown. Here we wait up to 60 s for such a holder to go away
; (an old copy still exiting, a security scan), log what Windows reports (program name, type,
; session, reason codes: no user names or paths), and if it stays, tell the user what to do.
; Never closes or ends anything itself.
!define CD_RMPI_SIZE 668 ; sizeof(RM_PROCESS_INFO): 12 + 512 + 128 + 4 * 4
!define CD_RM_MAX 8
!macro CD_WAIT_EXE_FREE
  !define CdW ${__LINE__}
  Push $0
  Push $1
  Push $2
  Push $3
  Push $4
  Push $5
  Push $6
  Push $7
  Push $8
  Push $R4
  Push $R5
  Push $R6
  Push $R7
  Push $R8
  Push $R9
  StrCpy $R9 0  ; ms waited
  StrCpy $R8 "" ; what was logged last
  System::Call 'kernel32::GetCurrentProcessId()i.r4'
  System::Call 'kernel32::ProcessIdToSessionId(i r4, *i .r4)'
  StrCpy $R6 $4 ; this installer's session
  IntOp $0 ${CD_RMPI_SIZE} * ${CD_RM_MAX}
  System::Alloc $0
  Pop $R4
  cd_w_loop_${CdW}:
    !insertmacro RestartManager_StartSession $R5
    ${If} $R5 == ""
      ${CdLog} "file check: Restart Manager session failed, leaving it to the standard check"
      Goto cd_w_done_${CdW}
    ${EndIf}
    !insertmacro RestartManager_RegisterFile $R5 "$INSTDIR\${MAINBINARYNAME}.exe"
    ${If} $0 <> 0
      ${CdLog} "file check: RmRegisterResources result $0"
      !insertmacro RestartManager_EndSession $R5
      Goto cd_w_done_${CdW}
    ${EndIf}
    StrCpy $2 ${CD_RM_MAX}
    System::Call 'RSTRTMGR::RmGetList(i R5, *i .r1, *i r2r2, p R4, *i .r3)i.r0'
    !insertmacro RestartManager_EndSession $R5
    ${If} $0 = 0
    ${AndIf} $2 = 0
      ${If} $R9 > 0
        ${CdLog} "file check: CubeDock.exe is free after $R9 ms"
      ${Else}
        ${CdLog} "file check: CubeDock.exe is not in use"
      ${EndIf}
      Goto cd_w_done_${CdW}
    ${EndIf}
    ; Describe each program Windows lists (only names Windows shows, ids, codes).
    StrCpy $R7 "result=$0 needed=$1 listed=$2 reasons=$3 installerSession=$R6"
    ${If} $0 = 0
      StrCpy $5 0
      ${Do}
        ${IfThen} $5 >= $2 ${|} ${ExitDo} ${|}
        IntOp $6 $5 * ${CD_RMPI_SIZE}
        IntOp $6 $6 + $R4
        ; RM_PROCESS_INFO: pid, start time (2 DWORDs), app name, service name, type, status, session
        System::Call '*$6(i .r7, i .r1, i .r1, &w256 .r8, &w64 .s, i .s, i .s, i .s)'
        ; System pushes .s outputs so the first one ends on top (checked in a real run).
        Pop $6 ; service short name
        Pop $1 ; type (1 window, 2 other window, 3 service, 4 Explorer, 5 console, 1000 critical)
        Pop $4 ; status
        Pop $0 ; session
        StrCpy $R7 "$R7 | pid=$7 name=$\"$8$\" service=$\"$6$\" type=$1 status=$4 session=$0"
        IntOp $5 $5 + 1
      ${Loop}
    ${EndIf}
    ${If} $R7 != $R8
      ${CdLog} "file check after $R9 ms: CubeDock.exe in use: $R7"
      StrCpy $R8 $R7
    ${EndIf}
    ${If} $R9 < 60000
      Sleep 1000
      IntOp $R9 $R9 + 1000
      Goto cd_w_loop_${CdW}
    ${EndIf}
    ; Still in use after 60 s.
    ${If} ${Silent}
      ${CdLog} "file check: still in use after 60 s; silent install, leaving it to the standard check"
      Goto cd_w_done_${CdW}
    ${EndIf}
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Windows says another program is still using CubeDock's files, so the update can't replace them yet.$\r$\n$\r$\n- If CubeDock is open in another Windows account, or was started with $\"Run as administrator$\", close it there.$\r$\n- Otherwise wait a minute, or restart Windows and run the update again.$\r$\n$\r$\nThen click Retry. Cancel leaves CubeDock, your servers and worlds as they are.$\r$\n$\r$\nDetails are in %TEMP%\CubeDock-install.log." IDRETRY cd_w_retry_${CdW}
    ${CdLog} "file check: user cancelled"
    System::Free $R4
    SetErrorLevel 2
    Abort "Cancelled. CubeDock and your servers were not changed."
    cd_w_retry_${CdW}:
    ${CdLog} "file check: user chose Retry"
    StrCpy $R9 0
    Goto cd_w_loop_${CdW}
  cd_w_done_${CdW}:
  System::Free $R4
  Pop $R9
  Pop $R8
  Pop $R7
  Pop $R6
  Pop $R5
  Pop $R4
  Pop $8
  Pop $7
  Pop $6
  Pop $5
  Pop $4
  Pop $3
  Pop $2
  Pop $1
  Pop $0
  !undef CdW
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
  !insertmacro CD_WAIT_EXE_FREE
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ${CdLog} "install finished"
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro CD_LOG_START "uninstall"
  !insertmacro CD_STOP_APP
  !insertmacro CD_WAIT_EXE_FREE
  ; CubeDock makes no Windows startup entry, firewall rule or scheduled task in this version,
  ; so there is nothing else to undo.
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${CdLog} "uninstall finished. Kept: servers, worlds and backups (%USERPROFILE%\ServerInstance or your chosen folder) and settings (%LOCALAPPDATA%\ServerInstance)."
!macroend
