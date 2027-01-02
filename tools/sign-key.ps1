# 앱 서명 열쇠를 이 PC 에서 만들어 GitHub 비밀값에 직접 넣게 돕습니다 (docs/SIGN-KEY.md). 한 번만 하면 됩니다.
#   열쇠는 화면 · 파일 · 로그 어디에도 적지 않고 클립보드에만 잠깐 올립니다. 이 스크립트는 아무 데도 보내지 않습니다.
param([string]$TestOut = '')   # 시험용: 클립보드 대신 이 파일에 적습니다
$ErrorActionPreference = 'Stop'
$NAME = 'DEBUG_KEYSTORE_B64'
$URL = 'https://github.com/hyunjeongshin83/SmokeFreeNote/settings/secrets/actions/new'
function Say($t) { Write-Host $t }

# 클립보드 기록(Win+V)과 기기 사이 동기화에 남지 않게 올립니다
function Put-Clip([string]$t) {
  Add-Type -AssemblyName System.Windows.Forms
  $d = New-Object System.Windows.Forms.DataObject
  $d.SetText($t)
  foreach ($k in 'ExcludeClipboardContentFromMonitorProcessing', 'CanIncludeInClipboardHistory', 'CanUploadToCloudClipboard') {
    $d.SetData($k, $false, (New-Object System.IO.MemoryStream(, [byte[]](0, 0, 0, 0))))
  }
  [System.Windows.Forms.Clipboard]::SetDataObject($d, $true, 10, 100)
}

function New-KeyText {
  $rsa = New-Object System.Security.Cryptography.RSACng 2048
  $req = New-Object System.Security.Cryptography.X509Certificates.CertificateRequest('CN=Android Debug, O=Android, C=US', $rsa, [System.Security.Cryptography.HashAlgorithmName]::SHA256, [System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $now = [DateTimeOffset]::UtcNow
  $cert = $req.CreateSelfSigned($now.AddDays(-1), $now.AddYears(30))
  # 비밀번호는 안드로이드 디버그 키가 늘 쓰는 값입니다. 지키는 것은 비밀번호가 아니라 GitHub 비밀값입니다
  return [Convert]::ToBase64String($cert.Export([System.Security.Cryptography.X509Certificates.X509ContentType]::Pfx, 'android'))
}

try { $key = New-KeyText } catch { Say "[멈춤] 열쇠를 만들지 못했어요: $($_.Exception.Message)"; Say '        윈도우 업데이트를 한 뒤 다시 해 주세요.'; exit 1 }
if ($TestOut) { [IO.File]::WriteAllText($TestOut, $key); Say '[시험] 적었어요'; exit 0 }

try {
  Say '[서명 열쇠] 만들었어요. GitHub 화면을 열게요. 로그인이 필요하면 먼저 해 주세요.'
  Put-Clip $NAME
  Start-Process $URL
  Say ''
  Say "1. Name 칸을 누르고 Ctrl+V  ($NAME 이 들어가요)"
  Read-Host '   넣었으면 여기로 돌아와 엔터' | Out-Null
  Put-Clip $key
  Say '2. Secret 칸을 누르고 Ctrl+V  (긴 글자가 들어가요. 다른 곳에는 붙여 넣지 마세요)'
  Say '3. 초록색 Add secret 누르기'
  Read-Host '   눌렀으면 여기로 돌아와 엔터' | Out-Null
  Say '[끝] 클립보드에서 지웠어요. 대화창에 "넣었어요"라고만 알려 주세요.'
} finally {
  try { Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Clipboard]::Clear() } catch { Say '클립보드를 비우지 못했어요. 아무 글자나 한 번 복사해 주세요.' }
  $key = $null
}
