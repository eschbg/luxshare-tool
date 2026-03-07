' =====================================================
' Luxshare_Tool.vbs
' Chay Node.js server HOAN TOAN AN - khong co terminal
' =====================================================

Dim WshShell, strDir, strServer

Set WshShell = CreateObject("WScript.Shell")

' Lay thu muc chua file VBS nay
strDir = Left(WScript.ScriptFullName, InStrRev(WScript.ScriptFullName, "\"))

' Duong dan den server.js
strServer = strDir & "server.js"

' Chay node truc tiep - KHONG qua cmd/bat
' Tham so 0 = an hoan toan, False = khong cho
WshShell.Run "node """ & strServer & """", 0, False

' Cho 2 giay de server khoi dong
WScript.Sleep 2000

' Mo trinh duyet
WshShell.Run "http://localhost:3000"

Set WshShell = Nothing