# wear-collect.ps1 -Mode phone 시험 (가짜 adb · 가짜 서버). 숫자 뽑기 → 이름·주소가 안 남는지 → 시계와 헷갈리지 않는지 → 올리기 · 끊김 뒤 이어 보내기 · 끊기
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path; $ps1 = "$here\..\wear-collect.ps1"
$out = Join-Path $env:TEMP ('wp-' + [guid]::NewGuid().ToString('N')); New-Item -ItemType Directory $out | Out-Null
$on = "$env:TEMP\fakeadb.on"; $ph = "$env:TEMP\fakeadb.phone"; Remove-Item $on, $ph -Force -ErrorAction SilentlyContinue
$script:fail = 0; function F($m) { Write-Host "FAIL $m"; $script:fail++ }
function Dump($maker, $lte, $nr, $now) {
  $x = 2147483647
  @('@maker', $maker, '@read',
    'WifiInfo: SSID: "우리집, RSSI: -11, Link speed: 5Mbps", BSSID: aa:bb:cc:dd:ee:ff, MAC: 02:00:00:00:00:00, IP: /192.168.0.7, Security type: 2, Supplicant state: COMPLETED, Wi-Fi standard: 6, RSSI: -52, Link speed: 866Mbps, Tx Link speed: 866Mbps, Frequency: 5180MHz, Net ID: 3',
    "      mSignalStrength=SignalStrength:{mCdma=Invalid,mLte=CellSignalStrengthLte: rssi=-63 rsrp=$lte rsrq=-9 rssnr=12 ta=$x level=4,mNr=CellSignalStrengthNr:{ csiRsrp = $x csiRsrq = $x ssRsrp = $nr ssRsrq = $x level = 0 },primary=CellSignalStrengthLte}",
    '  enabled: true', '  ConnectionState: STATE_CONNECTED', 'Current Battery Service state:', '  Max charging current: 0', '  Charge counter: 2890000', '  status: 3', '  level: 78', '  voltage: 4021', '  temperature: 312', '@now', $now, '@now') | Set-Content $ph -Encoding UTF8
}
function Run($in, $more) {
  $o = ($in | & $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ps1 -Mode phone -Out $out -Adb "$here\fakeadb.cmd" @more 2>&1 | Out-String); Write-Host $o; return $o
}
function Row { return ((Get-ChildItem $out -Filter 'phone-*.csv' | Sort-Object Name | Select-Object -Last 1 | Get-Content | Select-Object -Last 1) -replace '^\d+,', '') }
function One($want) { Run '' @('-Interval', '1', '-Hours', '0.00001') | Out-Null; $r = Row; if ($r -eq $want) { Write-Host "맞음 $r" } else { F "값: $r (바라던 값 $want)" } }

New-Item -Force $on | Out-Null   # 시계도 함께 이어져 있음: 휴대폰만 골라야 함
Dump 'samsung' -91 2147483647 -345;    One '-52,866,-91,4,1,1,-345,4021,31.2,78,0'
Dump 'samsung' 2147483647 -101 -345000; One '-52,866,-101,5,1,1,-345,4021,31.2,78,0'   # 5G · µA 로 주는 삼성
Dump 'Google' -91 2147483647 15000;    One '-52,866,-91,4,1,1,15,4021,31.2,78,0'        # 다른 회사는 늘 µA
@('@maker', 'samsung', '@read', '  enabled: false', 'Current Battery Service state:', '  status: 2', '  level: 50', '  voltage: 3900', '  temperature: 250', '@now', '@now') | Set-Content $ph -Encoding UTF8
One ',,,,0,0,,3900,25,50,1'
if (Get-ChildItem $out | Select-String -Pattern '우리집|aa:bb|192\.168' -Encoding UTF8) { F '와이파이 이름이나 주소가 남음' }

# 시계 앱 설치·모으기는 휴대폰만 이어져 있을 때 휴대폰을 고르면 안 됨
Remove-Item $on -Force
$o = ('' | & $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ps1 -Mode install -Out $out -Adb "$here\fakeadb.cmd" -Address FAKEPHONE 2>&1 | Out-String)
if ($o -notmatch '시계가 아니에요' -or $o -match '받아요') { F "휴대폰에 시계 앱을 깔려고 함: $o" } else { Write-Host '맞음 휴대폰에는 시계 앱을 깔지 않음' }

# 올리기: 가짜 서버
$env:FAKE = $out
$srv = Start-Process node -ArgumentList "`"$here\fake-cloud.mjs`"" -PassThru -WindowStyle Hidden
try {
  for ($i = 0; $i -lt 100; $i++) { try { $c = New-Object Net.Sockets.TcpClient('127.0.0.1', 18765); $c.Close(); break } catch { Start-Sleep -Milliseconds 200 } }
  Dump 'samsung' -91 2147483647 -345
  $cl = @('-Cloud', 'http://127.0.0.1:18765/', '-PairWait', '1', '-SendEvery', '2', '-Interval', '1')
  $o = Run 'y' ($cl + @('-Hours', '0.012'))
  if ($o -notmatch '012345') { F '숫자를 보여 주지 않음' }; if ($o -match 'a{64}') { F '토큰이 화면에 나옴' }
  if ((Get-Content "$out\.phone_token" -Raw) -match 'a{64}') { F '토큰을 잠그지 않고 둠' }
  $want = @(Get-ChildItem $out -Filter 'phone-*.csv' | Get-Content | Where-Object { $_ -match '^\d' }).Count; $got = @(Get-Content "$out\got" -Raw | ConvertFrom-Json | ForEach-Object { $_ }).Count
  Write-Host "모은 줄 $want · 서버 $got"; if ($got -lt $want - 2 -or $got -lt 5) { F '끊긴 뒤 이어 보내지 못함' }
  New-Item "$out\revoked" | Out-Null; Start-Sleep 1
  $o = Run '' ($cl + @('-Hours', '0.004')); if ($o -notmatch '연결을 끊으셨어요' -or (Test-Path "$out\.phone_token")) { F '끊은 뒤 안내가 없거나 토큰이 남음' }
} finally { Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue; Remove-Item $on, $ph -Force -ErrorAction SilentlyContinue }
if ($script:fail) { Write-Host "실패 $($script:fail)"; exit 1 } else { Write-Host '이상 없음'; exit 0 }
