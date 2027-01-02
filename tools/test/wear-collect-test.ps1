# wear-collect.ps1 시험 (가짜 adb). 모으기 40초 → 줄 수·겹침·정리 파일을 확인합니다.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$out = Join-Path $env:TEMP ("wc-" + [guid]::NewGuid().ToString('N'))
Remove-Item -Force "$env:TEMP\fakeadb.on" -ErrorAction SilentlyContinue
$t0 = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Out $out -Adb "$here\fakeadb.cmd" -Address 10.0.0.5:40001 -Interval 10 -Hours 0.0095 2>&1 | Write-Host
if (-not (Test-Path "$PSHOME\powershell.exe")) { pwsh -NoProfile -File "$here\..\wear-collect.ps1" -Out $out -Adb "$here\fakeadb.cmd" -Address 10.0.0.5:40001 -Interval 10 -Hours 0.0095 2>&1 | Write-Host }
$fail = 0
$acc = Get-ChildItem $out -Filter 'acc-*.csv'
if (-not $acc) { Write-Host 'FAIL 손 움직임 파일 없음'; exit 1 }
$ts = @(); foreach ($f in $acc) { $ts += Get-Content $f.FullName | Where-Object { $_ -match '^\d' } | ForEach-Object { [long]($_ -split ',')[0] } }
$dup = $ts.Count - @($ts | Sort-Object -Unique).Count
$sorted = @($ts | Sort-Object); $gapMax = 0
for ($i = 1; $i -lt $sorted.Count; $i++) { $g = $sorted[$i] - $sorted[$i-1]; if ($g -gt $gapMax) { $gapMax = $g } }
Write-Host "손 움직임 줄 $($ts.Count) · 겹친 줄 $dup · 가장 큰 틈 ${gapMax}ms"
if ($dup -ne 0) { Write-Host 'FAIL 같은 시각 줄이 두 번 들어감'; $fail++ }
if ($gapMax -gt 150) { Write-Host 'FAIL 줄 사이가 비었음'; $fail++ }
if ($ts.Count -lt 1500) { Write-Host 'FAIL 줄이 너무 적음 (2분 창 + 30초 이상이어야 함)'; $fail++ }
$hr = Get-ChildItem $out -Filter 'hr-*.csv'
if (-not $hr) { Write-Host 'FAIL 맥박 파일 없음'; $fail++ }
# 다시 시작: 표시(.state)가 기록보다 뒤처져 있어도 같은 줄이 두 번 들어가지 않아야 함 (Codex #154)
Set-Content -Path (Join-Path $out '.state') -Value '0,0' -Encoding ASCII
& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Out $out -Adb "$here\fakeadb.cmd" -Address 10.0.0.5:40001 -Interval 5 -Hours 0.003 2>&1 | Write-Host
$ts2 = @(); foreach ($f in (Get-ChildItem $out -Filter 'acc-*.csv')) { $ts2 += Get-Content $f.FullName | Where-Object { $_ -match '^\d' } | ForEach-Object { [long]($_ -split ',')[0] } }
$dup2 = $ts2.Count - @($ts2 | Sort-Object -Unique).Count
Write-Host "다시 시작 뒤 줄 $($ts2.Count) · 겹친 줄 $dup2"
if ($dup2 -ne 0) { Write-Host 'FAIL 다시 시작하면 같은 줄이 두 번 들어감'; $fail++ }
if ($ts2.Count -le $ts.Count) { Write-Host 'FAIL 다시 시작 뒤 새 줄이 없음'; $fail++ }
# 쓰다 끊긴 마지막 줄(줄바꿈 없음)이 있어도 다시 시작하면 깨진 줄이 없어야 함 (Codex #156)
$af0 = Get-ChildItem $out -Filter 'acc-*.csv' | Sort-Object Name | Select-Object -Last 1
[IO.File]::AppendAllText($af0.FullName, '1798000000000,1.2')
& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Out $out -Adb "$here\fakeadb.cmd" -Address 10.0.0.5:40001 -Interval 5 -Hours 0.001 2>&1 | Write-Host
$badl = @(Get-Content $af0.FullName | Where-Object { $_ -notmatch '^(t,ax,ay,az|\d+,-?[\d.]+,-?[\d.]+,-?[\d.]+)$' }).Count
Write-Host "끊긴 줄 뒤 깨진 줄 $badl"
if ($badl -ne 0) { Write-Host 'FAIL 끊긴 줄 뒤 깨진 줄이 있음'; $fail++ }
# 기록 파일이 읽기 전용이면 멈추고, 표시를 앞으로 옮기지 않아야 함 (Codex #154)
$st0 = (Get-Content (Join-Path $out '.state') -Raw).Trim()
$af = Get-ChildItem $out -Filter 'acc-*.csv' | Sort-Object Name | Select-Object -Last 1
$af.IsReadOnly = $true
& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Out $out -Adb "$here\fakeadb.cmd" -Address 10.0.0.5:40001 -Interval 5 -Hours 0.002 2>&1 | Write-Host
$ro = $LASTEXITCODE
$af.IsReadOnly = $false
$st1 = (Get-Content (Join-Path $out '.state') -Raw).Trim()
Write-Host "읽기 전용 때 끝 코드 $ro · 표시 $st0 → $st1"
if ($ro -eq 0) { Write-Host 'FAIL 쓰기 실패인데 멈추지 않음'; $fail++ }
if ($st1 -ne $st0) { Write-Host 'FAIL 쓰기 실패인데 표시가 앞으로 감'; $fail++ }
# 머리줄만 있는 새 날짜 파일이 가장 늦어도 그 앞 파일의 마지막 시각에서 이어야 함 (Codex #156)
Set-Content -Path (Join-Path $out '.state') -Value '0,0' -Encoding ASCII
[IO.File]::WriteAllText((Join-Path $out 'acc-2099-12-31.csv'), "t,ax,ay,az`n")
& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Out $out -Adb "$here\fakeadb.cmd" -Address 10.0.0.5:40001 -Interval 5 -Hours 0.001 2>&1 | Write-Host
$ts4 = @(Get-ChildItem $out -Filter 'acc-*.csv' | ForEach-Object { Get-Content $_.FullName } | Where-Object { $_ -match '^\d' } | ForEach-Object { $_.Split(',')[0] })
$d4 = $ts4.Count - @($ts4 | Sort-Object -Unique).Count
Write-Host "빈 새 날짜 파일 뒤 겹친 줄 $d4"
if ($d4 -ne 0) { Write-Host 'FAIL 빈 새 날짜 파일 뒤 겹침'; $fail++ }
Rename-Item (Join-Path $out 'acc-2099-12-31.csv') 'empty-day.txt'   # 정리는 실제 날짜로
# 정리는 adb 없이도 돼야 함 (Codex #154)
& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Mode summary -Out $out -Adb "C:\no\adb.exe" 2>&1 | Write-Host
$sum = Get-ChildItem $out -Filter 'summary-*.csv'
if (-not $sum) { Write-Host 'FAIL 정리 파일 없음'; $fail++ } else {
  $lines = Get-Content $sum[0].FullName -Encoding UTF8
  Write-Host ($lines -join "`n")
  if ($lines[0] -notmatch '맥박평균') { Write-Host 'FAIL 머리줄'; $fail++ }
  if (-not ($lines | Select-Object -Skip 1 | Where-Object { ($_ -split ',')[7] -match '^\d+$' })) { Write-Host 'FAIL 맥박 평균 칸이 비었음'; $fail++ }
}
# 설치: y 라고 답했을 때만 시계 앱이 자기 새 판을 설치하게 허용 (docs/WEAR-UPDATE.md)
$ops = "$env:TEMP\fakeadb.appops"; Remove-Item -Force $ops -ErrorAction SilentlyContinue
foreach ($ans in '', 'n', 'y') {
  $o = ($ans | & $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Mode install -Sign none -Out $out -Adb "$here\fakeadb.cmd" -Address 10.0.0.5:40001 2>&1 | Out-String)
  $n = 0; if (Test-Path $ops) { $n = @(Get-Content $ops).Count }
  Write-Host "설치 답 '$ans' → 허용 명령 $n 번"
  if ($o -notmatch '깔고 열었어요') { Write-Host "FAIL 설치가 끝나지 않음: $o"; $fail++ }
  if ($ans -ne 'y' -and $n -ne 0) { Write-Host 'FAIL y 가 아닌데 허용함'; $fail++ }
  if ($ans -eq 'y' -and ($n -ne 1 -or (Get-Content $ops -Raw) -notmatch 'appops set kr\.medit\.smokefreenote REQUEST_INSTALL_PACKAGES allow' -or $o -notmatch '허용했어요')) { Write-Host "FAIL y 인데 허용하지 않음: $o"; $fail++ }
}
Remove-Item -Force $ops -ErrorAction SilentlyContinue
# 서명이 다른 옛 판: 「지우기」라고 적었을 때만 지우고 깔아야 함 (docs/SIGN-KEY.md)
$un = "$env:TEMP\fakeadb.uninstall"; Remove-Item -Force $un -ErrorAction SilentlyContinue
foreach ($ans in '', 'y', '지우기') {
  New-Item -Force "$env:TEMP\fakeadb.oldsig" | Out-Null
  $in = Join-Path $env:TEMP 'fakeadb.answers'; [IO.File]::WriteAllText($in, "$ans`r`nn`r`n", [Text.Encoding]::GetEncoding([Console]::InputEncoding.CodePage))
  $o = (cmd /c "`"$PSHOME\powershell.exe`" -NoProfile -ExecutionPolicy Bypass -File `"$here\..\wear-collect.ps1`" -Mode install -Sign none -Out `"$out`" -Adb `"$here\fakeadb.cmd`" -Address 10.0.0.5:40001 < `"$in`" 2>&1" | Out-String)
  $n = 0; if (Test-Path $un) { $n = @(Get-Content $un).Count }
  Write-Host "옛 판 답 '$ans' → 지운 횟수 $n"
  if ($ans -ne '지우기' -and ($n -ne 0 -or $o -match '깔고 열었어요' -or $o -notmatch '그대로 두었어요')) { Write-Host "FAIL 묻지 않고 지우거나 깔았음: $o"; $fail++ }
  if ($ans -eq '지우기' -and ($n -ne 1 -or (Get-Content $un -Raw) -notmatch 'uninstall kr\.medit\.smokefreenote' -or $o -notmatch '깔고 열었어요')) { Write-Host "FAIL 지우고 깔지 못함: $o"; $fail++ }
  if ($o -notmatch '없어지는 것') { Write-Host 'FAIL 없어지는 것을 말하지 않음'; $fail++ }
}
# 묻는 사이에 다른 창에서 새 판이 깔렸으면 지우지 않음 (Sourcery #168)
Remove-Item -Force $un -ErrorAction SilentlyContinue
New-Item -Force "$env:TEMP\fakeadb.oldsig" | Out-Null; New-Item -Force "$env:TEMP\fakeadb.race" | Out-Null
$o = (cmd /c "`"$PSHOME\powershell.exe`" -NoProfile -ExecutionPolicy Bypass -File `"$here\..\wear-collect.ps1`" -Mode install -Sign none -Out `"$out`" -Adb `"$here\fakeadb.cmd`" -Address 10.0.0.5:40001 < `"$in`" 2>&1" | Out-String)
if ((Test-Path $un) -or $o -notmatch '깔고 열었어요') { Write-Host "FAIL 새로 깔린 앱을 지움: $o"; $fail++ } else { Write-Host '묻는 사이 깔린 새 판은 지우지 않음' }
# 받은 앱의 서명: 안드로이드 apksigner 가 읽은 지문과 같으면 깔고, 다르면 깔지도 지우지도 않음
$apk = Join-Path $env:TEMP 'smokefreenote-wear-debug.apk'
$tool = Get-ChildItem "$env:ANDROID_HOME\build-tools\*\apksigner.bat" | Sort-Object FullName | Select-Object -Last 1
$hex = ((& $tool.FullName verify --print-certs $apk 2>$null | Out-String) -replace '(?s).*?certificate SHA-256 digest: ([0-9a-f]{64}).*', '$1').ToUpper()
$fp = ($hex -split '(..)' | Where-Object { $_ }) -join ':'
Write-Host "apksigner 지문 $fp"
foreach ($c in @($fp, 1), @(('00:' * 31 + '00'), 0)) {
  New-Item -Force "$env:TEMP\fakeadb.oldsig" | Out-Null; Remove-Item -Force $un, "$env:TEMP\fakeadb.install" -ErrorAction SilentlyContinue
  $o = (cmd /c "`"$PSHOME\powershell.exe`" -NoProfile -ExecutionPolicy Bypass -File `"$here\..\wear-collect.ps1`" -Mode install -Sign $($c[0]) -Out `"$out`" -Adb `"$here\fakeadb.cmd`" -Address 10.0.0.5:40001 < `"$in`" 2>&1" | Out-String)
  $did = (Test-Path $un) -or (Test-Path "$env:TEMP\fakeadb.install")
  if ($c[1] -and $o -notmatch '깔고 열었어요') { Write-Host "FAIL 같은 서명인데 못 깔음: $o"; $fail++ }
  if (-not $c[1] -and ($did -or $o -notmatch '서명이 등록된 것과 달라요')) { Write-Host "FAIL 다른 서명인데 지우거나 깔음: $o"; $fail++ }
}
Remove-Item -Force $un, "$env:TEMP\fakeadb.install", "$env:TEMP\fakeadb.oldsig", "$env:TEMP\fakeadb.answers" -ErrorAction SilentlyContinue
if ($fail) { Write-Host "실패 $fail"; exit 1 } else { Write-Host '이상 없음'; exit 0 }
