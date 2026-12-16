; Stream Manager's installer also adds a "Chat+ (Stream Manager)" Start menu entry, so searching
; for Chat+ still finds it. That entry opens the Chat+ screen; "Stream Manager" opens the Stream
; screen. It isn't called plain "Chat+" because that's standalone Chat+'s own shortcut, and
; uninstalling one app would take the other's entry with it.
!macro NSIS_HOOK_POSTINSTALL
  CreateShortcut "$SMPROGRAMS\Chat+ (Stream Manager).lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--chat" "$INSTDIR\${MAINBINARYNAME}.exe" 0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$SMPROGRAMS\Chat+ (Stream Manager).lnk"
!macroend
