# 가짜 adb — wear-collect.ps1 시험용. 실제 기기 없이 2분 창(10Hz 손 움직임, 1Hz 맥박)을 지금 시각 기준으로 돌려줍니다.
$a = @($args); $dev = ''
if ($a.Count -ge 2 -and $a[0] -eq '-s') { $dev = $a[1]; $a = $a[2..($a.Count - 1)] }
switch ($a[0]) {
  'devices' { "List of devices attached"; if (Test-Path "$env:TEMP\fakeadb.on") { "10.0.0.5:40001`tdevice" }; if (Test-Path "$env:TEMP\fakeadb.phone") { "FAKEPHONE`tdevice" }; exit 0 }
  'connect' { New-Item -Force "$env:TEMP\fakeadb.on" | Out-Null; "connected to $($a[1])"; exit 0 }
  'install' { Add-Content "$env:TEMP\fakeadb.install" 'i'; if (Test-Path "$env:TEMP\fakeadb.oldsig") { if (Test-Path "$env:TEMP\fakeadb.race") { Remove-Item -Force "$env:TEMP\fakeadb.oldsig", "$env:TEMP\fakeadb.race" }; 'adb: failed to install x.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package kr.medit.smokefreenote signatures do not match newer version; ignoring!]'; exit 1 }; 'Success'; exit 0 }
  'uninstall' { Add-Content "$env:TEMP\fakeadb.uninstall" ($a -join ' '); Remove-Item -Force "$env:TEMP\fakeadb.oldsig" -ErrorAction SilentlyContinue; 'Success'; exit 0 }
  'shell' {
    if ($a[1] -eq 'appops') { if ($a[2] -eq 'set') { Add-Content "$env:TEMP\fakeadb.appops" ($a -join ' ') } elseif (Test-Path "$env:TEMP\fakeadb.appops") { "$($a[4]): allow" } else { "$($a[4]): default" }; exit 0 }
    if ("$($a[1])" -like 'getprop *') { if ($dev -eq 'FAKEPHONE') { 'phone' } else { 'nosdcard,watch' }; exit 0 }
    if ("$($a[1])" -like 'echo @maker*') { Get-Content "$env:TEMP\fakeadb.phone" -Encoding UTF8; exit 0 }
    if ($a[1] -eq 'run-as') { "uid=10123($($a[2])) gid=10123"; exit 0 }
    if ($a[1] -eq 'dumpsys') { "  * ServiceRecord{1 u0 kr.medit.smokefreenote/.wear.SenseService}"; exit 0 }
    exit 0
  }
  'exec-out' {
    $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); $s = $now - 120000
    if ($a[4] -eq 'files/test_last.csv') {
      $o = New-Object System.Collections.Generic.List[string]; $o.Add('t,ax,ay,az')
      for ($t = $s - ($s % 100); $t -le $now; $t += 100) { $ph = ($t / 1000.0); $o.Add(('{0},{1:0.000},{2:0.000},{3:0.000}' -f $t, ([math]::Sin($ph) * 9), 1.2, ([math]::Cos($ph) * 9))) }
      ($o -join "`n").Replace(',', ',') ; exit 0
    }
    if ($a[4] -eq 'files/test_hr.csv') {
      't,bpm'; for ($t = $s - ($s % 1000); $t -le $now; $t += 1000) { "$t,$(70 + ($t / 1000) % 7)" }; exit 0
    }
    exit 1
  }
  default { exit 0 }
}
