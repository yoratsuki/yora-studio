Option Explicit
Dim fso, shell, appDir, profileDir, url, chromePaths, p, launched
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
appDir = fso.GetParentFolderName(WScript.ScriptFullName)
profileDir = appDir & "\chrome-profile"
url = "http://localhost:3457"

' Langsung nyalakan node server.js di background (0 CMD), lalu tunggu /api/ping siap (maks ~15 dtk)
shell.CurrentDirectory = appDir
shell.Run "node server.js", 0, False

Dim http, i
For i = 1 To 60
  On Error Resume Next
  Set http = CreateObject("MSXML2.ServerXMLHTTP.6.0")
  http.setTimeouts 500, 500, 500, 500
  http.Open "GET", url & "/api/ping", False
  http.Send
  If Err.Number = 0 And http.Status = 200 Then
    Set http = Nothing
    On Error GoTo 0
    Exit For
  End If
  Err.Clear
  Set http = Nothing
  On Error GoTo 0
  WScript.Sleep 250
Next

chromePaths = Array( _
  shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%LocalAppData%") & "\Google\Chrome\Application\chrome.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles(x86)%") & "\Microsoft\Edge\Application\msedge.exe", _
  shell.ExpandEnvironmentStrings("%ProgramFiles%") & "\Microsoft\Edge\Application\msedge.exe" _
)

launched = False
For Each p In chromePaths
  If fso.FileExists(p) Then
    shell.Run Chr(34) & p & Chr(34) & " --user-data-dir=" & Chr(34) & profileDir & Chr(34) & " --profile-directory=YoraStudio --no-first-run --no-default-browser-check --disable-features=Translate --app=" & Chr(34) & url & Chr(34), 1, False
    launched = True
    Exit For
  End If
Next

If Not launched Then
  shell.Run url, 1, False
End If
