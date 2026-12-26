Option Explicit
Dim fso, shell, appDir, desktopDir, shortcutPath, lnk
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

appDir = fso.GetParentFolderName(WScript.ScriptFullName)
desktopDir = shell.SpecialFolders("Desktop")
shortcutPath = desktopDir & "\Yora Studio.lnk"

Set lnk = shell.CreateShortcut(shortcutPath)
lnk.TargetPath = appDir & "\Yora Studio.vbs"
lnk.WorkingDirectory = appDir
lnk.IconLocation = appDir & "\yora-studio.ico,0"
lnk.Description = "Yora Studio - Editor Video Panel Manga & Shorts"
lnk.Save

MsgBox "Shortcut 'Yora Studio' dengan ikon resmi sudah dibuat di Desktop!", 64, "Yora Studio"
