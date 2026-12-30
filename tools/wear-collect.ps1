# wear-collect.ps1 — 윈도우 PC 에서 픽셀 워치(금연·금주노트 시계 앱 시험판)의 손 움직임·맥박을 모으고 정리합니다.
# Termux 의 wear 명령을 윈도우로 옮긴 것입니다.
#
# 쓰는 법 (PowerShell):
#   powershell -ExecutionPolicy Bypass -File wear-collect.ps1                 모으기 (Ctrl+C 로 멈춤)
#   powershell -ExecutionPolicy Bypass -File wear-collect.ps1 -Mode install   시계 앱 시험판 깔기
#   powershell -ExecutionPolicy Bypass -File wear-collect.ps1 -Mode summary   모은 기록을 5분 단위로 정리
#
# 어떻게 모으나: 시계 앱 시험판은 마지막 2분의 손 움직임(test_last.csv)과 맥박(test_hr.csv)만 시계 안에 남깁니다.
#   이 스크립트는 60초마다 두 파일을 읽어, 이미 받은 시각보다 뒤의 줄만 PC 파일에 덧붙입니다 (2분 창이 겹쳐서 빠짐 없이 이어짐).
#   PC 가 꺼지거나 와이파이가 끊긴 동안은 비고, 빈 구간은 gaps.csv 에 적습니다.
# 어디에 두나: 이 PC 의 폴더 하나(기본 $HOME\wear-data)에만 둡니다. 어디로도 올리지 않습니다. 올릴지는 쓰는 분이 정합니다.
# 판정하지 않습니다: 숫자(표본 수·흔들림·팔 든 각도·맥박)만 냅니다.
# 기억하는 것: 마지막으로 이은 시계 IP 하나(.last_ip). 페어링 코드·계정은 적어 두지 않습니다.
# 시험: GitHub Actions windows-latest 에서 가짜 adb 로만 돌려 봤습니다. 실제 시계·실제 윈도우 PC 에서는 아직 돌려 보지 못했습니다.
param(
  [ValidateSet('collect','install','summary')][string]$Mode = 'collect',
  [int]$Interval = 60,
  [double]$Hours = 0,
  [string]$Out = (Join-Path $HOME 'wear-data'),
  [string]$Address = '',
  [string]$Adb = '',
  [string]$Date = ''
)
$ErrorActionPreference = 'Continue'
$PKG = 'kr.medit.smokefreenote'
$APK = 'https://github.com/hyunjeongshin83/SmokeFreeNote/releases/download/apk-latest/smokefreenote-wear-debug.apk'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$LAST = Join-Path $Out '.last_ip'
$STATE = Join-Path $Out '.state'

function Say($m) { Write-Host $m }
function Stop-With($why, $todo) { Write-Host "멈췄어요: $why" -ForegroundColor Yellow; Write-Host "할 일: $todo"; exit 1 }

function Find-Adb {
  if ($Adb -and (Test-Path $Adb)) { return $Adb }
  $c = Get-Command adb -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @((Join-Path $HOME 'platform-tools\adb.exe'), (Join-Path $env:LOCALAPPDATA 'Android\Sdk\platform-tools\adb.exe'))) {
    if ($p -and (Test-Path $p)) { return $p }
  }
  Stop-With 'adb 를 찾지 못했어요.' "구글 공식 페이지 https://developer.android.com/tools/releases/platform-tools 에서 Windows 용 SDK Platform-Tools 를 받아 약관을 읽고 동의한 뒤, 압축을 $HOME\platform-tools 에 풀어 주세요. 그다음 이 명령을 다시 실행하세요."
}
$script:AdbExe = $null   # 매개변수 $Adb 와 다른 이름 (PowerShell 은 대소문자를 가리지 않음) · 모으기·설치 때만 찾습니다 (정리는 adb 없이도 됩니다 · Codex #154)
function A { $o = & $script:AdbExe @args 2>&1 | Out-String; return $o }

function Dev-Ok($d) { $l = (A devices) -split "`r?`n"; return [bool]($l | Where-Object { $_ -match ('^' + [regex]::Escape($d) + '\s+device\s*$') }) }

function Ask-Addr($what) {
  $ip = ''; if (Test-Path $LAST) { $ip = (Get-Content $LAST -Raw).Trim() }
  for ($i = 0; $i -lt 3; $i++) {
    $hint = ''; if ($ip) { $hint = " (IP 가 $ip 그대로면 포트 숫자만)" }
    $v = (Read-Host "시계 「무선 디버깅」 $what 화면의 IP 주소:포트$hint").Trim()
    if ($v -match '^\d+$' -and $ip) { $v = "${ip}:$v" }
    if ($v -match '^\d{1,3}(\.\d{1,3}){3}:\d{2,5}$') { return $v }
    Say '      192.168.0.5:41234 처럼 넣어 주세요.'
  }
  Stop-With '주소를 받지 못했어요.' '시계 설정 → 개발자 옵션 → 무선 디버깅 화면의 숫자를 넣어 주세요.'
}

function Connect-Watch {
  if (-not $script:AdbExe) { $script:AdbExe = Find-Adb }
  if ($Address) { $a = $Address } else {
    $net = @((A devices) -split "`r?`n" | Where-Object { $_ -match '^\d{1,3}(\.\d{1,3}){3}:\d+\s+device\s*$' } | ForEach-Object { ($_ -split '\s+')[0] })
    if ($net.Count -eq 1) { Say "[잇기] 이미 이어진 시계를 써요: $($net[0])"; return $net[0] }
    Say '[잇기] 시계와 이 PC 가 같은 와이파이(또는 휴대폰 핫스팟)에 있어야 해요. 블루투스만으로는 안 돼요.'
    $a = Ask-Addr '첫'
  }
  $o = A connect $a
  if (-not (Dev-Ok $a)) {
    if ($o -match 'refused|No route|unreachable|timed out|timeout') { Stop-With "연결 실패: $($o.Trim())" '시계와 PC 가 같은 와이파이인지, 시계 화면이 켜져 있는지, 무선 디버깅 첫 화면 맨 위 숫자인지 확인하고 다시 해 주세요.' }
    Say '[잇기] 이 PC 와 처음이라 페어링이 필요해요. 시계에서 「새 기기와 페어링」을 누르세요 (그 화면은 켜 둔 채로).'
    $p = Ask-Addr '「새 기기와 페어링」'
    $k = ''
    for ($i = 0; $i -lt 3; $i++) { $k = (Read-Host '그 화면의 「Wi-Fi 페어링 코드」 6자리').Trim(); if ($k -match '^\d{6}$') { break }; $k = '' }
    if (-not $k) { Stop-With '페어링 코드를 받지 못했어요.' '시계 화면의 6자리를 넣어 주세요.' }
    $o = A pair $p $k
    if ($o -notmatch '(?i)success') { Stop-With "페어링 실패: $($o.Trim())" '페어링 화면을 다시 열고 새 코드로 해 주세요.' }
    Say '      페어링됐어요. 시계에서 무선 디버깅 첫 화면으로 돌아가 주세요.'
    $o = A connect $a
    if (-not (Dev-Ok $a)) { Stop-With "연결 실패: $($o.Trim())" '첫 화면의 IP 주소:포트를 다시 확인해 주세요.' }
  }
  Set-Content -Path $LAST -Value ($a -replace ':\d+$', '') -Encoding ASCII
  Say "[잇기] 연결됐어요: $a"
  return $a
}

function Install-App($d) {
  $f = Join-Path $env:TEMP 'smokefreenote-wear-debug.apk'
  Say '[설치] 시계 앱 시험판을 받아요…'
  try { Invoke-WebRequest -UseBasicParsing -Uri $APK -OutFile $f } catch { Stop-With '시계 앱 파일을 받지 못했어요.' 'PC 인터넷을 확인하고 다시 해 주세요.' }
  $o = A -s $d install -r $f
  if ($o -notmatch 'Success') { Stop-With "설치 실패: $($o.Trim())" '시계 저장 공간을 확인하거나, 시계에서 「금연·금주노트 시계」를 지운 뒤 다시 해 주세요.' }
  A -s $d shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 | Out-Null
  Say '[설치] 깔고 열었어요. 시계에서 「켜기」를 누르고, 신체 센서(심박)를 물으면 허용하면 맥박도 모아요.'
}

function Check-App($d) {
  if ((A -s $d shell run-as $PKG id) -notmatch 'uid=') { Stop-With '시계 앱 파일을 읽을 수 없어요 (옛 판이거나 앱이 없음).' "다음 명령으로 시험판을 먼저 까세요: powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Mode install" }
  for ($i = 0; $i -lt 3; $i++) {
    if ((A -s $d shell dumpsys activity services $PKG) -match 'SenseService') { return }
    Read-Host '시계 앱에서 「켜기」를 누른 뒤 엔터' | Out-Null
  }
  Stop-With '시계 앱이 모으고 있지 않아요.' '시계에서 금연·금주노트 앱을 열고 「켜기」를 누른 뒤 다시 해 주세요.'
}

function Read-Watch($d, $file) {
  $raw = & $script:AdbExe -s $d exec-out run-as $PKG cat "files/$file" 2>$null
  if ($LASTEXITCODE -ne 0) { return $null }
  return @($raw | ForEach-Object { $_ -split "`n" } | Where-Object { $_ -match '^\d{12,},' } | ForEach-Object { $_.TrimEnd("`r") })
}

function Day-Of([long]$t) { return [DateTimeOffset]::FromUnixTimeMilliseconds($t).ToLocalTime().ToString('yyyy-MM-dd') }

function Append-New($rows, [long]$last, $prefix, $header) {
  $n = 0; $max = $last; $first = 0L
  $byDay = @{}
  foreach ($r in $rows) {
    $t = [long]($r.Substring(0, $r.IndexOf(',')))
    if ($t -le $last) { continue }
    if ($first -eq 0) { $first = $t }
    $k = Day-Of $t
    if (-not $byDay.ContainsKey($k)) { $byDay[$k] = New-Object System.Collections.Generic.List[string] }
    $byDay[$k].Add($r); $n++; if ($t -gt $max) { $max = $t }
  }
  # 쓰기에 실패하면 표시(.state)를 앞으로 옮기지 않고 멈춥니다 — 못 쓴 줄을 건너뛰지 않게 (Codex #154)
  try {
    foreach ($k in ($byDay.Keys | Sort-Object)) {   # 날짜 순서대로 — 자정을 넘긴 묶음에서 뒤 날짜만 쓰이고 앞 날짜가 빠지지 않게 (Codex #154)
      $p = Join-Path $Out "$prefix-$k.csv"
      if (-not (Test-Path $p)) { [IO.File]::WriteAllText($p, "$header`n") }
      [IO.File]::AppendAllText($p, (($byDay[$k] -join "`n") + "`n"))
    }
  } catch { Stop-With "기록 파일에 쓰지 못했어요: $($_.Exception.Message)" "$Out 폴더가 읽기 전용이 아닌지, 디스크 공간이 있는지 확인하고 다시 실행해 주세요. 이미 받은 줄은 그대로 있어요." }
  return @($n, $max, $first)
}

function Last-T($prefix) {
  $files = @(Get-ChildItem -Path $Out -Filter "$prefix-*.csv" -ErrorAction SilentlyContinue | Sort-Object Name -Descending)
  if ($files.Count -eq 0) { return 0L }
  # 쓰다 끊겨 줄바꿈 없이 끝난 마지막 줄은 잘라 냅니다 — 시계의 2분 창이 그 줄을 다시 줍니다 (Codex #156)
  $f = $files[0]
  $b = [IO.File]::ReadAllBytes($f.FullName)
  if ($b.Length -gt 0 -and $b[$b.Length - 1] -ne 10) {
    $i = [Array]::LastIndexOf($b, [byte]10)
    $fs = [IO.File]::Open($f.FullName, 'Open', 'ReadWrite'); try { $fs.SetLength($i + 1) } finally { $fs.Close() }
  }
  # 머리줄만 있는 새 날짜 파일이면 그 앞 날짜 파일에서 찾습니다 (Codex #156)
  foreach ($f in $files) {
    $l = Get-Content -Path $f.FullName -Tail 5 | Where-Object { $_ -match '^\d{12,},' } | Select-Object -Last 1
    if ($l) { return [long]($l.Substring(0, $l.IndexOf(','))) }
  }
  return 0L
}

function Collect {
  $d = Connect-Watch
  Check-App $d
  $la = 0L; $lh = 0L
  if (Test-Path $STATE) { $s = (Get-Content $STATE -Raw).Trim() -split ','; $la = [long]$s[0]; $lh = [long]$s[1] }
  # 기록 파일의 마지막 시각을 믿습니다 — 덧붙인 뒤 표시를 남기기 전에 멈췄어도 같은 줄이 두 번 들어가지 않게 (Codex #154)
  $la = [math]::Max($la, (Last-T 'acc')); $lh = [math]::Max($lh, (Last-T 'hr'))
  $end = $null; if ($Hours -gt 0) { $end = (Get-Date).AddHours($Hours) }
  Say "[모으기] $Interval 초마다 시계에서 읽어 $Out 에 덧붙여요. 멈추려면 Ctrl+C. 기록은 이 PC 에만 있어요."
  $fail = 0; $total = 0
  try {
    while ($true) {
      $acc = Read-Watch $d 'test_last.csv'
      if ($null -eq $acc) {
        $fail++
        Say "$(Get-Date -Format HH:mm:ss)  시계를 읽지 못했어요 ($fail). 다시 이어 봐요."
        A connect $d | Out-Null
      } else {
        $fail = 0
        $r = Append-New $acc $la 'acc' 't,ax,ay,az'
        if ($la -gt 0 -and $r[2] -gt 0 -and ($r[2] - $la) -gt 5000) {
          $g = Join-Path $Out 'gaps.csv'; if (-not (Test-Path $g)) { [IO.File]::WriteAllText($g, "from,to,seconds`n") }
          [IO.File]::AppendAllText($g, "$la,$($r[2]),$([math]::Round(($r[2]-$la)/1000))`n")
        }
        $la = [long]$r[1]
        Set-Content -Path $STATE -Value "$la,$lh" -Encoding ASCII -ErrorAction Stop
        $hr = Read-Watch $d 'test_hr.csv'
        $h = @(0, $lh, 0); if ($hr) { $h = Append-New $hr $lh 'hr' 't,bpm' }
        $lh = [long]$h[1]
        Set-Content -Path $STATE -Value "$la,$lh" -Encoding ASCII -ErrorAction Stop
        $total += $r[0]
        $note = ''; if ($acc.Count -eq 0) { $note = '  (시계 파일이 비었어요: 화면이 꺼졌거나 「켜기」가 꺼졌을 수 있어요)' }
        Say "$(Get-Date -Format HH:mm:ss)  손 움직임 +$($r[0])줄  맥박 +$($h[0])줄$note"
      }
      if ($end -and (Get-Date) -ge $end) { break }
      Start-Sleep -Seconds $Interval
    }
  } finally {
    Say "[끝] 이번에 손 움직임 $total 줄을 모았어요. 정리: powershell -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Mode summary"
  }
}

function Summary {
  $files = Get-ChildItem -Path $Out -Filter 'acc-*.csv' | Sort-Object Name
  if ($Date) { $files = $files | Where-Object { $_.Name -eq "acc-$Date.csv" } }
  if (-not $files) { Stop-With "$Out 에 모은 기록이 없어요." '먼저 모으기를 돌려 주세요.' }
  $inv = [Globalization.CultureInfo]::InvariantCulture
  foreach ($f in $files) {
    $day = $f.BaseName.Substring(4)
    $b = @{}
    foreach ($l in [IO.File]::ReadLines($f.FullName)) {
      $p = $l.Split(','); if ($p.Count -lt 4 -or $p[0] -eq 't') { continue }
      $t = [long]$p[0]; $x = [double]::Parse($p[1], $inv); $y = [double]::Parse($p[2], $inv); $z = [double]::Parse($p[3], $inv)
      $k = [math]::Floor($t / 300000)
      if (-not $b.ContainsKey($k)) { $b[$k] = @{ n = 0; s = 0.0; q = 0.0; e = 0.0; up = 0; hn = 0; hs = 0.0; lo = 999; hi = 0; t0 = $t; t1 = $t } }
      $o = $b[$k]; $m = [math]::Sqrt($x*$x + $y*$y + $z*$z)
      $el = [math]::Atan2([math]::Abs($x), [math]::Sqrt($y*$y + $z*$z)) * 57.2958
      $o.n++; $o.s += $m; $o.q += $m*$m; $o.e += $el; if ($el -ge 60) { $o.up++ }; if ($t -lt $o.t0) { $o.t0 = $t }; if ($t -gt $o.t1) { $o.t1 = $t }
    }
    $hf = Join-Path $Out "hr-$day.csv"
    if (Test-Path $hf) {
      foreach ($l in [IO.File]::ReadLines($hf)) {
        $p = $l.Split(','); if ($p.Count -lt 2 -or $p[0] -eq 't') { continue }
        $t = [long]$p[0]; $v = [int]$p[1]; $k = [math]::Floor($t / 300000)
        if (-not $b.ContainsKey($k)) { $b[$k] = @{ n = 0; s = 0.0; q = 0.0; e = 0.0; up = 0; hn = 0; hs = 0.0; lo = 999; hi = 0; t0 = $t; t1 = $t } }
        $o = $b[$k]; $o.hn++; $o.hs += $v; if ($v -lt $o.lo) { $o.lo = $v }; if ($v -gt $o.hi) { $o.hi = $v }
      }
    }
    $rows = New-Object System.Collections.Generic.List[string]
    $rows.Add('시작,끝,표본,초당표본,흔들림,팔든각도평균,팔60도이상비율,맥박평균,맥박최저,맥박최고')
    foreach ($k in ($b.Keys | Sort-Object)) {
      $o = $b[$k]
      $st = [DateTimeOffset]::FromUnixTimeMilliseconds([long]$k * 300000).ToLocalTime()
      $rate = ''; $sd = ''; $em = ''; $upr = ''
      if ($o.n -gt 0) {
        $mu = $o.s / $o.n; $v = $o.q / $o.n - $mu*$mu; if ($v -lt 0) { $v = 0 }
        $span = ($o.t1 - $o.t0) / 1000.0; if ($span -lt 1) { $span = 1 }; $rate = ($o.n / $span).ToString('0.0', $inv); $sd = [math]::Sqrt($v).ToString('0.00', $inv)
        $em = ($o.e / $o.n).ToString('0', $inv); $upr = ($o.up / $o.n).ToString('0.00', $inv)
      }
      $ha = ''; $hl = ''; $hh = ''; if ($o.hn -gt 0) { $ha = ($o.hs / $o.hn).ToString('0', $inv); $hl = "$($o.lo)"; $hh = "$($o.hi)" }
      $rows.Add("$($st.ToString('HH:mm')),$($st.AddMinutes(5).ToString('HH:mm')),$($o.n),$rate,$sd,$em,$upr,$ha,$hl,$hh")
    }
    $sp = Join-Path $Out "summary-$day.csv"
    [IO.File]::WriteAllText($sp, (($rows -join "`r`n") + "`r`n"), (New-Object Text.UTF8Encoding $true))
    Say "[정리] $day : 5분 칸 $($b.Count)개 → $sp"
    $rows | Select-Object -First 13 | ForEach-Object { Say "  $_" }
    if ($b.Count -gt 12) { Say "  … (나머지는 파일에)" }
  }
  $g = Join-Path $Out 'gaps.csv'
  if (Test-Path $g) { Say "빈 구간 기록: $g (PC·와이파이가 끊겼던 때)" }
  Say '숫자만 정리했어요. 마셨는지·피곤한지 같은 판정은 하지 않아요.'
}

switch ($Mode) {
  'install' { $d = Connect-Watch; Install-App $d }
  'summary' { Summary }
  default { Collect }
}
