; Stream Manager's installer also adds a "Chat+" Start menu entry, so searching for Chat+ still
; finds it. That entry opens the Chat+ screen; "Stream Manager" opens the Stream screen.
!macro NSIS_HOOK_POSTINSTALL
  CreateShortcut "$SMPROGRAMS\Chat+.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "--chat" "$INSTDIR\${MAINBINARYNAME}.exe" 0
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  Delete "$SMPROGRAMS\Chat+.lnk"
!macroend
