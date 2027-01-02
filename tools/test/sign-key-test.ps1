# sign-key.ps1 시험: 윈도우에서 만든 열쇠로 실제 APK 꼴 파일을 서명하고, 두 번 만들면 서로 다른지 봅니다.
param([Parameter(Mandatory)][string]$Dir)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
New-Item -ItemType Directory -Force $dir | Out-Null
$fail = 0
foreach ($n in 'a', 'b') {
  $o = (& $PSHOME\powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$here\..\sign-key.ps1" -Sign none -TestOut "$dir\$n.txt" 2>&1 | Out-String)
  if (-not (Test-Path "$dir\$n.txt")) { Write-Host "FAIL 열쇠를 만들지 못함: $o"; exit 1 }
  $k = [IO.File]::ReadAllText("$dir\$n.txt")
  if ($o.Contains($k.Substring(100, 40))) { Write-Host 'FAIL 열쇠가 화면에 나옴'; $fail++ }
  if ($k.Length -gt 40000) { Write-Host 'FAIL GitHub 비밀값 한도(48KB)에 가까움'; $fail++ }
}
if ([IO.File]::ReadAllText("$dir\a.txt") -eq [IO.File]::ReadAllText("$dir\b.txt")) { Write-Host 'FAIL 두 열쇠가 같음'; $fail++ }
Write-Host "열쇠 길이 $((Get-Item "$dir\a.txt").Length)"
# 클립보드에 그대로 올라가는지 (-STA)
$src = [IO.File]::ReadAllText("$here\..\sign-key.ps1")
$fn = $src.Substring($src.IndexOf('function Put-Clip'), $src.IndexOf('function Clear-Clip') - $src.IndexOf('function Put-Clip'))
[IO.File]::WriteAllText("$dir\clip.ps1", $fn + "`nPut-Clip 'ABC123'; if ([System.Windows.Forms.Clipboard]::GetText() -ne 'ABC123') { exit 3 }; exit 0")
[IO.File]::WriteAllText("$dir\look.ps1", "Add-Type -AssemblyName System.Windows.Forms; if ([System.Windows.Forms.Clipboard]::ContainsText()) { exit 4 }; exit 0")
$ps = "$PSHOME\powershell.exe"
& $ps -STA -NoProfile -ExecutionPolicy Bypass -File "$dir\clip.ps1" 2>&1 | Write-Host
if ($LASTEXITCODE -ne 0) { Write-Host "FAIL 클립보드에 안 올라감 $LASTEXITCODE"; $fail++ }
& $ps -STA -NoProfile -ExecutionPolicy Bypass -File "$dir\look.ps1"
if ($LASTEXITCODE -ne 4) { Write-Host 'FAIL 시험 준비: 클립보드에 글자가 있어야 함'; $fail++ }
# 등록 순서를 끝까지 돌린 뒤 스크립트 스스로 비우는지 (Sourcery #168)
$o = ("`r`n`r`n`r`n" | & $ps -STA -NoProfile -ExecutionPolicy Bypass -File "$here\..\sign-key.ps1" -Sign none -NoBrowser 2>&1 | Out-String)
if ($o -notmatch '클립보드에서 지웠어요') { Write-Host "FAIL 등록 순서가 끝나지 않음: $o"; $fail++ }
if ($o -match '[A-Za-z0-9+/]{60,}') { Write-Host 'FAIL 등록 순서에서 열쇠가 화면에 나옴'; $fail++ }
& $ps -STA -NoProfile -ExecutionPolicy Bypass -File "$dir\look.ps1"
if ($LASTEXITCODE -ne 0) { Write-Host 'FAIL 끝난 뒤 클립보드에 글자가 남음'; $fail++ } else { Write-Host '클립보드 비움 확인' }
# 이미 등록돼 있으면 새 열쇠를 만들지 않음
$o = (& $ps -NoProfile -ExecutionPolicy Bypass -File "$here\..\sign-key.ps1" -Sign 'AA:BB:CC:DD:EE:FF' -TestOut "$dir\c.txt" 2>&1 | Out-String)
if ((Test-Path "$dir\c.txt") -or $o -notmatch '이미 등록돼') { Write-Host "FAIL 등록된 열쇠를 모르고 바꿈: $o"; $fail++ }
if ($fail) { Write-Host "실패 $fail"; exit 1 } else { Write-Host '이상 없음'; exit 0 }
