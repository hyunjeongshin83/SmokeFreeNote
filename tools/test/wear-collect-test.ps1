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
& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\wear-collect.ps1" -Mode summary -Out $out -Adb "$here\fakeadb.cmd" 2>&1 | Write-Host
$sum = Get-ChildItem $out -Filter 'summary-*.csv'
if (-not $sum) { Write-Host 'FAIL 정리 파일 없음'; $fail++ } else {
  $lines = Get-Content $sum[0].FullName -Encoding UTF8
  Write-Host ($lines -join "`n")
  if ($lines[0] -notmatch '맥박평균') { Write-Host 'FAIL 머리줄'; $fail++ }
  if (-not ($lines | Select-Object -Skip 1 | Where-Object { ($_ -split ',')[7] -match '^\d+$' })) { Write-Host 'FAIL 맥박 평균 칸이 비었음'; $fail++ }
}
if ($fail) { Write-Host "실패 $fail"; exit 1 } else { Write-Host '이상 없음'; exit 0 }
