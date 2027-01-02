# wear-collect.ps1 — 윈도우 PC 에서 픽셀 워치(금연·금주노트 시계 앱 시험판)의 손 움직임·맥박을 모으고 정리합니다.
# 휴대폰에는 아무것도 깔지 않습니다 (Termux 도 필요 없음).
#
# 쓰는 법 (PowerShell):
#   powershell -ExecutionPolicy Bypass -File wear-collect.ps1                 모으기 (Ctrl+C 로 멈춤)
#   powershell -ExecutionPolicy Bypass -File wear-collect.ps1 -Mode install   시계 앱 시험판 깔기
#   powershell -ExecutionPolicy Bypass -File wear-collect.ps1 -Mode summary   모은 기록을 5분 단위로 정리
#   powershell -ExecutionPolicy Bypass -File wear-collect.ps1 -Mode phone     휴대폰의 신호 세기와 배터리 전류를 1분마다 적기 (PC 가 켜진 동안만)
#
# 시계 앱 0.3 부터는 시계에서 「클라우드로 보내기」를 켜면 PC 없이 시계가 바로 보냅니다. 그때는 -Mode install 한 번이면 되고 모으기는 안 켜도 됩니다 (docs/WEAR-CLOUD.md).
# 어떻게 모으나: 시계 앱 시험판은 마지막 2분의 손 움직임(test_last.csv)과 맥박(test_hr.csv)만 시계 안에 남깁니다.
#   이 스크립트는 60초마다 두 파일을 읽어, 이미 받은 시각보다 뒤의 줄만 PC 파일에 덧붙입니다 (2분 창이 겹쳐서 빠짐 없이 이어짐).
#   PC 가 꺼지거나 와이파이가 끊긴 동안은 비고, 빈 구간은 gaps.csv 에 적습니다.
# 어디에 두나: 이 PC 의 폴더 하나(기본 $HOME\wear-data)에만 둡니다. 시계 기록은 어디로도 올리지 않습니다 (기록 화면에서 파일을 골라 올릴 수 있음). 휴대폰 신호는 y 라고 답하고 기록 화면에 숫자를 넣었을 때만 본인 서버로 갑니다.
# 판정하지 않습니다: 숫자(표본 수·흔들림·팔 든 각도·맥박)만 냅니다.
# 기억하는 것: 마지막으로 이은 시계 IP 하나(.last_ip)와 휴대폰 IP 하나(.last_phone_ip). 휴대폰 신호를 올리면 보내기용 토큰(.phone_token, 이 윈도우 사용자만 풀 수 있게 잠금). 페어링 코드·계정은 적어 두지 않습니다.
# 시험: GitHub Actions windows-latest 에서 가짜 adb 로만 돌려 봤습니다. 실제 시계·실제 윈도우 PC 에서는 아직 돌려 보지 못했습니다.
param(
  [ValidateSet('collect','install','summary','phone')][string]$Mode = 'collect',
  [int]$Interval = 60,
  [double]$Hours = 0,
  [string]$Out = (Join-Path $HOME 'wear-data'),
  [string]$Address = '',
  [string]$Adb = '',
  [string]$Date = '',
  [string]$Cloud = 'https://xaclqvveppvccdpebzsz.supabase.co/functions/v1/wear',
  [int]$SendEvery = 15,
  [int]$PairWait = 3,
  [string]$Sign = ''   # 시험용: 등록된 서명 지문 (none = 아직 등록 전)
)
$ErrorActionPreference = 'Continue'
$PKG = 'kr.medit.smokefreenote'
$PAGE = 'https://hyunjeongshin83.github.io/SmokeFreeNote/wear/'
$APK = 'https://github.com/hyunjeongshin83/SmokeFreeNote/releases/download/apk-latest/smokefreenote-wear-debug.apk'
try { [Console]::OutputEncoding = [Text.Encoding]::UTF8 } catch {}
New-Item -ItemType Directory -Force -Path $Out | Out-Null
$LAST = Join-Path $Out '.last_ip'
$WHO = '시계'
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
    $v = (Read-Host "$WHO 「무선 디버깅」 $what 화면의 IP 주소:포트$hint").Trim()
    if ($v -match '^\d+$' -and $ip) { $v = "${ip}:$v" }
    if ($v -match '^\d{1,3}(\.\d{1,3}){3}:\d{2,5}$') { return $v }
    Say '      192.168.0.5:41234 처럼 넣어 주세요.'
  }
  Stop-With '주소를 받지 못했어요.' "$WHO 설정 → 개발자 옵션 → 무선 디버깅 화면의 숫자를 넣어 주세요."
}

# 시계인지 휴대폰인지. 둘 다 이어져 있을 때 시계 앱을 휴대폰에 깔지 않게 늘 확인합니다 (앱 이름이 같아 휴대폰 앱을 덮을 수 있음)
function Is-Watch($d) { return (A -s $d shell 'getprop ro.build.characteristics; getprop ro.product.model') -match 'watch' }
function All-Devices { return @((A devices) -split "`r?`n" | Where-Object { $_ -match '^\S+\s+device\s*$' } | ForEach-Object { ($_ -split '\s+')[0] }) }

# 주소로 잇기. 처음이면 페어링까지
function Join-Device($a) {
  $o = A connect $a
  if (-not (Dev-Ok $a)) {
    if ($o -match 'refused|No route|unreachable|timed out|timeout') { Stop-With "연결 실패: $($o.Trim())" "$WHO 와 PC 가 같은 와이파이인지, $WHO 화면이 켜져 있는지, 무선 디버깅 첫 화면 맨 위 숫자인지 확인하고 다시 해 주세요." }
    Say "[잇기] 이 PC 와 처음이라 페어링이 필요해요. $WHO 에서 「새 기기와 페어링」(또는 「페어링 코드로 기기 페어링」)을 누르세요 (그 화면은 켜 둔 채로)."
    $p = Ask-Addr '「새 기기와 페어링」'
    $k = ''
    for ($i = 0; $i -lt 3; $i++) { $k = (Read-Host '그 화면의 「Wi-Fi 페어링 코드」 6자리').Trim(); if ($k -match '^\d{6}$') { break }; $k = '' }
    if (-not $k) { Stop-With '페어링 코드를 받지 못했어요.' "$WHO 화면의 6자리를 넣어 주세요." }
    $o = A pair $p $k
    if ($o -notmatch '(?i)success') { Stop-With "페어링 실패: $($o.Trim())" '페어링 화면을 다시 열고 새 코드로 해 주세요.' }
    Say "      페어링됐어요. $WHO 에서 무선 디버깅 첫 화면으로 돌아가 주세요."
    $o = A connect $a
    if (-not (Dev-Ok $a)) { Stop-With "연결 실패: $($o.Trim())" '첫 화면의 IP 주소:포트를 다시 확인해 주세요.' }
  }
}

function Connect-Watch {
  if (-not $script:AdbExe) { $script:AdbExe = Find-Adb }
  if ($Address) { $a = $Address } else {
    $w = @(All-Devices | Where-Object { Is-Watch $_ })
    if ($w.Count -ge 1) { Say "[잇기] 이미 이어진 시계를 써요: $($w[0])"; return $w[0] }
    Say '[잇기] 시계와 이 PC 가 같은 와이파이(또는 휴대폰 핫스팟)에 있어야 해요. 블루투스만으로는 안 돼요.'
    $a = Ask-Addr '첫'
  }
  Join-Device $a
  if (-not (Is-Watch $a)) { Stop-With "이어진 기기가 시계가 아니에요: $a" '휴대폰이 아니라 시계의 무선 디버깅 첫 화면 숫자를 넣어 주세요. 아무것도 깔지 않았어요.' }
  Set-Content -Path $LAST -Value ($a -replace ':\d+$', '') -Encoding ASCII
  Say "[잇기] 연결됐어요: $a"
  return $a
}

# 받은 APK 를 서명한 인증서의 SHA-256 지문 (APK Signature Scheme v2). 못 읽으면 빈 글자
function Get-ApkSigner($path) {
  try {
    $b = [IO.File]::ReadAllBytes($path); $e = $b.Length - 22
    while ($e -ge 0 -and [BitConverter]::ToUInt32($b, $e) -ne 0x06054b50) { $e-- }
    $cd = [int][BitConverter]::ToUInt32($b, $e + 16)
    if ([Text.Encoding]::ASCII.GetString($b, $cd - 16, 16) -ne 'APK Sig Block 42') { return '' }
    $p = $cd - [int][BitConverter]::ToUInt64($b, $cd - 24)
    while ($p -lt $cd - 24) {
      $len = [int][BitConverter]::ToUInt64($b, $p)
      if ([BitConverter]::ToUInt32($b, $p + 8) -eq 0x7109871a) {
        $q = $p + 12 + 4 + 4 + 4                                   # 서명자들 · 서명자 · 서명된 자료의 길이 칸
        $q += 4 + [int][BitConverter]::ToUInt32($b, $q) + 4        # 해시 목록을 건너뛰고 인증서 목록 길이 칸까지
        $n = [int][BitConverter]::ToUInt32($b, $q)
        $sha = [Security.Cryptography.SHA256]::Create()
        return [BitConverter]::ToString($sha.ComputeHash($b, $q + 4, $n)).Replace('-', ':')
      }
      $p += 8 + $len
    }
  } catch {}
  return ''
}

# main 에 적힌 서명 지문 (docs/SIGN-KEY.md). 아직 등록 전이면 빈 글자
function Get-SignWant {
  if ($Sign) { return ($Sign -replace '^none$', '') }
  try { $t = (Invoke-WebRequest -UseBasicParsing -Uri 'https://raw.githubusercontent.com/hyunjeongshin83/SmokeFreeNote/main/android/signing-cert.sha256').Content }
  catch { Stop-With '앱 서명을 확인하지 못했어요. 아무것도 깔지 않았어요.' 'PC 인터넷을 확인하고 다시 해 주세요.' }
  return (($t -split "`n" | Where-Object { $_ -notmatch '^#' }) -join '').Trim()
}

function Install-App($d) {
  $f = Join-Path $env:TEMP 'smokefreenote-wear-debug.apk'
  Say '[설치] 시계 앱 시험판을 받아요…'
  try { Invoke-WebRequest -UseBasicParsing -Uri $APK -OutFile $f } catch { Stop-With '시계 앱 파일을 받지 못했어요.' 'PC 인터넷을 확인하고 다시 해 주세요.' }
  # 지우거나 깔기 전에, 받은 앱이 등록된 열쇠로 서명됐는지 봅니다 (Sourcery #168)
  $want = Get-SignWant
  if ($want -and (Get-ApkSigner $f) -ne $want) { Stop-With '받은 앱의 서명이 등록된 것과 달라요. 아무것도 지우거나 깔지 않았어요.' 'Claude 에게 "앱 서명이 달라요"라고 알려 주세요.' }
  $o = A -s $d install -r $f
  # 서명이 다른 옛 판이 깔려 있으면 덮어 깔 수 없습니다. 지우면 없어지는 것을 말하고, 본인이 「지우기」라고 적었을 때만 지웁니다 (docs/SIGN-KEY.md)
  if ($o -match 'UPDATE_INCOMPATIBLE|signatures do not match') {
    Say '[설치] 시계에 서명이 다른 옛 판이 있어 덮어 깔 수 없어요. 옛 판을 지워야 새 판이 깔려요.'
    Say '       없어지는 것: 시계 앱 안의 마지막 2분 움직임·맥박, 아직 클라우드로 못 보낸 기록, 앱 설정과 클라우드 연결'
    Say '       남는 것: 이 PC 에 모은 파일, 이미 클라우드에 올라간 기록'
    if (-not $want) { Say '       참고: 서명 열쇠를 아직 등록하기 전이라, 지금 깔면 다음 새 판 때 한 번 더 지워야 해요. 등록한 뒤에 까는 쪽이 좋아요.' }
    if ((Read-Host '       옛 판을 지우고 새 판을 깔까요? 그러려면 「지우기」라고 적고 엔터 (그냥 엔터 = 그만두기)').Trim() -ne '지우기') { Stop-With '옛 판을 그대로 두었어요. 아무것도 바뀌지 않았어요.' '지워도 되면 같은 명령을 다시 하고 「지우기」라고 적어 주세요.' }
    # 묻는 사이에 다른 창에서 이미 깔았을 수 있어, 지우기 직전에 한 번 더 덮어 깔아 봅니다 (Sourcery #168)
    $o = A -s $d install -r $f
    if ($o -match 'UPDATE_INCOMPATIBLE|signatures do not match') {
      $u = A -s $d uninstall $PKG
      if ($u -notmatch 'Success') { Stop-With "옛 판을 지우지 못했어요: $($u.Trim())" '시계에서 「금연·금주노트 시계」를 직접 지운 뒤 다시 해 주세요.' }
      $o = A -s $d install -r $f
    }
  }
  if ($o -notmatch 'Success') { Stop-With "설치 실패: $($o.Trim())" '시계 저장 공간을 확인하거나, 시계에서 「금연·금주노트 시계」를 지운 뒤 다시 해 주세요.' }
  A -s $d shell monkey -p $PKG -c android.intent.category.LAUNCHER 1 | Out-Null
  # 다음부터는 시계의 「새 판 확인」으로 (docs/WEAR-UPDATE.md). 시계에 허용 화면이 없을 수 있어 이어져 있는 지금 물어봅니다. 기본은 허용하지 않음
  $y = (Read-Host '[새 판] 다음부터 PC 없이 시계에서 이 앱의 새 판을 받게 허용할까요? 설치할 때마다 시계에서 직접 눌러야 돼요 (y/N)').Trim()
  if ($y -match '^[yYㅛ]$') {
    A -s $d shell appops set $PKG REQUEST_INSTALL_PACKAGES allow | Out-Null
    if ((A -s $d shell appops get $PKG REQUEST_INSTALL_PACKAGES) -match 'allow') { Say '[새 판] 허용했어요. 다음부터 시계 앱 맨 아래 「새 판 확인」을 누르세요.' } else { Say '[새 판] 허용되지 않았어요. 시계에서 「새 판 확인」을 누를 때 뜨는 화면에서 허용해 보세요.' }
  }
  Say '[설치] 깔고 열었어요. 시계에서 「켜기」를 누르고, 신체 센서(심박)를 물으면 허용하면 맥박도 모아요.'
  Say '[클라우드] PC 없이 모으려면 시계에서 「클라우드로 보내기」 → 「동의하고 연결」을 누르고, 뜨는 여섯 자리 숫자를 기록 화면의 「기기 연결」에 넣으세요:'
  Say "           $PAGE"
  Say '           연결되면 시계가 바로 보내므로 이 PC 는 꺼도 돼요. 시계의 무선 디버깅도 꺼 주세요.'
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

# ── 휴대폰 신호 (-Mode phone) ──
# 휴대폰에는 아무것도 깔지 않고 adb 읽기 명령만 씁니다. 필요한 줄만 휴대폰 안에서 고르고, 여기서 숫자만 남깁니다.
# 와이파이 이름·주소, 기지국 번호, 블루투스 기기 이름·주소는 읽은 글에서 바로 버리고 적지도 보내지도 않습니다.
$PHEAD = 't,wifi_dbm,wifi_mbps,cell_dbm,cell_gen,bt_on,bt_link,ma,mv,temp,pct,charging'
$PTOK = Join-Path $Out '.phone_token'; $PSENT = Join-Path $Out '.phone_sent'
# 큰따옴표를 쓰지 않습니다 (Windows PowerShell 5.1 이 바깥 프로그램에 넘길 때 없앰)
$PCMD = 'echo @maker; getprop ro.product.manufacturer; echo @read; cmd wifi status 2>/dev/null | grep WifiInfo: ; dumpsys telephony.registry 2>/dev/null | grep mSignalStrength= ; dumpsys bluetooth_manager 2>/dev/null | grep -E ''^ *(enabled|ConnectionState):'' ; dumpsys battery 2>/dev/null; echo @now; cmd battery get current_now 2>/dev/null | head -n1; echo @now; cat /sys/class/power_supply/battery/current_now 2>/dev/null'

function Connect-Phone {
  if (-not $script:AdbExe) { $script:AdbExe = Find-Adb }
  $script:WHO = '휴대폰'; $script:LAST = Join-Path $Out '.last_phone_ip'
  if ($Address) { $a = $Address } else {
    for ($i = 0; $i -lt 4; $i++) {
      $ph = @(All-Devices | Where-Object { -not (Is-Watch $_) })
      if ($ph.Count -eq 1) { Say '[잇기] 휴대폰과 이어졌어요.'; return $ph[0] }
      if ($ph.Count -gt 1) { Stop-With '휴대폰이 두 대 이상 이어져 있어요.' '기록할 휴대폰만 남기고 빼 주세요.' }
      if ($i -eq 0) {
        Say '[잇기] 휴대폰을 USB 선으로 이 PC 에 꽂고, 휴대폰 설정 → 개발자 옵션 → USB 디버깅을 켠 뒤 휴대폰에 뜨는 「허용」을 누르세요.'
        Say '      USB 디버깅이 안 켜지면 삼성 「보안 위험 자동 차단」이 막는 것일 수 있어요. 끌지는 직접 정해 주세요.'
      } else { Say '      아직 휴대폰이 보이지 않아요. 선과 휴대폰 화면의 「허용」을 확인해 주세요.' }
      $v = (Read-Host '      됐으면 엔터. 선 없이 하려면 w 를 넣고 엔터').Trim()
      if ($v -match '^[wWㅈ]$') { break }
    }
    if ($v -notmatch '^[wWㅈ]$') { Stop-With '휴대폰을 찾지 못했어요.' 'USB 선을 바꿔 보거나, 다시 실행해 w 를 넣고 무선 디버깅으로 해 주세요.' }
    Say '[잇기] 휴대폰 설정 → 개발자 옵션 → 무선 디버깅을 켜세요. 휴대폰과 이 PC 가 같은 와이파이에 있어야 해요.'
    $a = Ask-Addr '첫'
  }
  Join-Device $a
  if (Is-Watch $a) { Stop-With "이어진 기기가 시계예요: $a" '휴대폰의 무선 디버깅 첫 화면 숫자를 넣어 주세요.' }
  Set-Content -Path $LAST -Value ($a -replace ':\d+$', '') -Encoding ASCII
  Say '[잇기] 휴대폰과 이어졌어요.'
  return $a
}

function Num($s, $re, $lo, $hi) { if ($s -match $re) { $n = [double]$Matches[1]; if ($n -ge $lo -and $n -le $hi) { return [string][int]$n } }; return '' }

function Read-Phone($d, [long]$t) {
  $maker = ''; $sec = ''; $wd = ''; $wm = ''; $cd = ''; $cg = ''; $be = ''; $bl = ''; $cu = ''; $mv = ''; $te = ''; $pc = ''; $ch = ''
  $inv = [Globalization.CultureInfo]::InvariantCulture
  foreach ($l in ((A -s $d shell $PCMD) -split "`r?`n")) {
    if ($l -match '^@(\w+)') { $sec = $Matches[1]; continue }
    if ($sec -eq 'maker') { if ($l.Trim()) { $maker = $l.Trim().ToLower() }; continue }
    if ($sec -eq 'now') { if (-not $cu -and $l -match '^\s*(-?\d+)\s*$') { $cu = $Matches[1] }; continue }
    if ($l -match 'WifiInfo:' -and -not $wd) { $s = $l -replace '^.*Supplicant state:', ''; $wd = Num $s ', RSSI: (-?\d+)' -126 -1; if ($wd) { $wm = Num $s ', Link speed: (\d+)' 0 50000 }; continue }   # 이름이 든 앞부분은 버림
    if ($l -match 'mSignalStrength=' -and -not $cd) { $cd = Num $l 'ssRsrp = (-?\d+)' -160 -1; if ($cd) { $cg = '5' } else { $cd = Num $l ' rsrp=(-?\d+)' -160 -1; if ($cd) { $cg = '4' } }; continue }
    if ($l -match '^ *enabled: (\w+)' -and -not $be) { $be = [string][int]($Matches[1] -eq 'true'); continue }
    if ($l -match '^ *ConnectionState: (\w+)' -and -not $bl) { $bl = [string][int]($Matches[1] -eq 'STATE_CONNECTED'); continue }
    if ($l -match '^ *level: (\d+)') { $pc = $Matches[1] } elseif ($l -match '^ *voltage: (\d+)') { $mv = $Matches[1] }
    elseif ($l -match '^ *temperature: (-?\d+)') { $te = ([double]$Matches[1] / 10).ToString('0.#', $inv) } elseif ($l -match '^ *status: (\d+)') { $ch = [string][int]($Matches[1] -eq '2') }   # 2 = 충전 중
    elseif ($l -match '^ *current now: *(-?\d+)') { $cu = $Matches[1] }
  }
  if ($cu) { $c = [double]$cu; if ($maker -ne 'samsung' -or [math]::Abs($c) -gt 20000) { $c = [math]::Round($c / 1000) }; if ([math]::Abs($c) -gt 12000) { $cu = '' } else { $cu = [string][int]$c } }   # 안드로이드는 µA, 삼성은 mA 로 주는 기종이 있음
  if ($be -eq '0') { $bl = '0' }
  return "$t,$wd,$wm,$cd,$cg,$be,$bl,$cu,$mv,$te,$pc,$ch"
}

function Post($body, $token) {   # 돌려주는 것: 상태 번호와 답. 닿지 못하면 0
  $h = @{}; if ($token) { $h['Authorization'] = "Bearer $token" }
  try { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 } catch {}
  try { return @(200, (Invoke-RestMethod -Method Post -Uri $Cloud -Headers $h -ContentType 'application/json; charset=utf-8' -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 30)) }
  catch { $c = 0; try { $c = [int]$_.Exception.Response.StatusCode } catch {}; return @($c, $null) }
}
function Get-Token { try { $s = ConvertTo-SecureString ((Get-Content $PTOK -Raw -ErrorAction Stop).Trim()) -ErrorAction Stop; return (New-Object Net.NetworkCredential('', $s)).Password } catch { return '' } }

function Link-Phone {   # 본인이 기록 화면에서 숫자를 넣어야 보낼 수 있습니다
  if (Get-Token) { return $true }
  $y = (Read-Host '[올리기] 본인 서버(일본 도쿄)에도 올릴까요? 이미 적어 둔 줄까지 숫자만 올라가고 본인 로그인으로만 보여요. 올리려면 y, PC 에만 두려면 엔터').Trim()
  if ($y -notmatch '^(y|Y|ㅛ|네|예)$') { return $false }
  $r = Post '{"action":"pair_start","label":"휴대폰 신호"}' ''
  if (-not $r[1].code) { Say '[올리기] 서버에 닿지 못했어요. 이번에는 PC 에만 모아요.'; return $false }
  Say "[올리기] 아래 화면을 열어 로그인하고, 「기기 연결」에 이 숫자를 넣으세요 (10분 안에): $($r[1].code)"; Say "         $PAGE"
  $sec = $r[1].secret; $stop = (Get-Date).AddMinutes(10)
  while ((Get-Date) -lt $stop) {
    Start-Sleep -Seconds $PairWait
    $p = Post "{`"action`":`"pair_poll`",`"secret`":`"$sec`"}" ''
    if ($p[1].status -eq 'linked') { ConvertTo-SecureString $p[1].token -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -Path $PTOK -Encoding ASCII; Say '[올리기] 연결됐어요.'; return $true }
    if ($p[0] -eq 410) { break }
  }
  Say '[올리기] 시간이 지났어요. 이번에는 PC 에만 모아요. 다시 하려면 이 명령을 한 번 더 실행하세요.'; return $false
}

function Send-Phone {   # 아직 안 보낸 줄만 900줄씩. 서버가 받았다고 한 데까지만 표시하므로 끊겨도 이어집니다. 연결이 끊겼으면 $false
  while ($true) {
    $last = 0L; if (Test-Path $PSENT) { $x = (Get-Content $PSENT -Raw).Trim(); if ($x -match '^\d+$') { $last = [long]$x } }
    $rows = New-Object System.Collections.Generic.List[string]; $new = $last
    foreach ($f in (Get-ChildItem -Path $Out -Filter 'phone-*.csv' -ErrorAction SilentlyContinue | Sort-Object Name)) {
      foreach ($l in [IO.File]::ReadLines($f.FullName)) {
        $p = $l.Split(','); if ($rows.Count -ge 900 -or $p.Count -ne 12 -or $p[0] -notmatch '^\d+$' -or [long]$p[0] -le $last) { continue }
        $rows.Add('[' + (@($p | ForEach-Object { if ($_ -match '^-?\d+(\.\d+)?$') { $_ } else { 'null' } }) -join ',') + ']'); $new = [long]$p[0]
      }
    }
    if ($rows.Count -eq 0) { return $true }
    $r = Post ('{"action":"push_signal","rows":[' + ($rows -join ',') + ']}') (Get-Token)
    if ($r[0] -eq 200) { Set-Content -Path $PSENT -Value "$new" -Encoding ASCII; Say "$(Get-Date -Format HH:mm:ss)  서버로 $($rows.Count)줄 보냈어요."; continue }
    if ($r[0] -eq 401) { Remove-Item $PTOK -Force -ErrorAction SilentlyContinue; Say '[올리기] 기록 화면에서 이 연결을 끊으셨어요. 이제 PC 에만 모아요.'; return $false }
    if ($r[0] -eq 507) { Say '[올리기] 서버 자리가 찼어요. 기록 화면에서 오래된 기록을 지우면 이어서 보내요.' }
    return $true   # 끊김 → 다음 차례에 다시
  }
}

function Phone {
  $d = Connect-Phone
  $up = Link-Phone
  $end = $null; if ($Hours -gt 0) { $end = (Get-Date).AddHours($Hours) }
  Say "[모으기] $Interval 초마다 휴대폰의 신호 세기와 배터리 전류를 $Out 에 적어요. 이 PC 가 켜져 있고 휴대폰이 이어진 동안만 모여요. 멈추려면 Ctrl+C."
  Say '      USB 선으로 이으면 충전 중이라, 배터리 전류는 충전하는 동안의 값이에요.'
  $total = 0; $miss = 0; $i = 0
  try {
    while ($true) {
      $now = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds(); $row = Read-Phone $d $now; $c = $row.Split(',')
      if (($c[1..11] -join '') -match '\d') {
        $miss = 0; $f = Join-Path $Out "phone-$(Day-Of $now).csv"
        try { if (-not (Test-Path $f)) { [IO.File]::WriteAllText($f, "$PHEAD`n") }; [IO.File]::AppendAllText($f, "$row`n") } catch { Stop-With "기록 파일에 쓰지 못했어요: $($_.Exception.Message)" "$Out 폴더와 디스크 공간을 확인해 주세요." }
        $total++
        $n = @($c | ForEach-Object { if ($_ -eq '') { '없음' } else { $_ } }); $bt = '없음'; if ($c[5] -eq '0') { $bt = '꺼짐' } elseif ($c[6] -eq '1') { $bt = '연결됨' } elseif ($c[5] -eq '1') { $bt = '켜짐' }
        Say "$(Get-Date -Format HH:mm:ss)  와이파이 $($n[1]) dBm  통신사 $($n[3]) dBm  블루투스 $bt  전류 $($n[7]) mA  온도 $($n[9])도"
      } else {
        $miss++; Say "$(Get-Date -Format HH:mm:ss)  휴대폰 값을 읽지 못했어요 ($miss). 다시 이어 봐요."
        if ($d -match ':\d+$') { A connect $d | Out-Null }
        if ($miss -eq 3) { Say '      선이 빠졌거나 디버깅이 꺼졌을 수 있어요. 다시 켠 뒤 Ctrl+C 로 멈추고 이 명령을 다시 실행해 주세요.' }
      }
      $i++; if ($up -and ($i -eq 1 -or $i % $SendEvery -eq 0)) { $up = Send-Phone }
      if ($end -and (Get-Date) -ge $end) { break }
      Start-Sleep -Seconds $Interval
    }
  } finally {
    Say "[끝] 이번에 휴대폰 기록 $total 줄을 모았어요. 다 쓰셨으면 휴대폰의 USB 디버깅과 무선 디버깅을 꺼 주세요."
  }
}

switch ($Mode) {
  'install' { $d = Connect-Watch; Install-App $d }
  'summary' { Summary }
  'phone' { Phone }
  default { Collect }
}
