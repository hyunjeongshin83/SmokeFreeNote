#!/data/data/com.termux/files/usr/bin/bash
# 금연·금주노트 시계 앱(픽셀 워치)을 휴대폰 Termux 에서 무선 디버깅으로 깔기 — 사람은 시계에 보이는 숫자만 넣습니다.
# 쓰는 법 (Termux 에 한 줄):  curl -fsSLo w.sh https://raw.githubusercontent.com/hyunjeongshin83/SmokeFreeNote/main/tools/termux-wear-install.sh && bash w.sh
# 블루투스만으로는 안 됩니다: Wear OS 3 부터 블루투스 디버깅을 지원하지 않습니다 (developer.android.com · Debug a Wear OS app). 같은 와이파이가 필요합니다.
# 이 스크립트는 열쇠·계정·기록을 읽거나 보내지 않습니다. 받는 것은 공개 릴리스의 시계 APK 하나입니다.
set -u
APK_URL="https://github.com/hyunjeongshin83/SmokeFreeNote/releases/download/apk-latest/smokefreenote-wear-debug.apk"
PKG="kr.medit.smokefreenote"
APK="$HOME/smokefreenote-wear.apk"
# 입력은 화면(/dev/tty)에서 받습니다 — curl … | bash 로 돌려도 숫자를 물을 수 있게. 시험할 때는 WEAR_TTY 로 파일을 줍니다
{ exec 3< "${WEAR_TTY:-/dev/tty}"; } 2>/dev/null || exec 3<&0   # 오류 숨김은 여는 순간에만 (물음은 stderr 로 나가야 보입니다 · Codex #139)

say(){ printf '%s\n' "$*"; }
stop(){ say ""; say "멈췄어요: $1"; say "다음에 할 일: $2"; exit 1; }
ask(){ local v; printf '%s' "$1" >&2; IFS= read -r v <&3 || v=""; printf '%s' "$v" | tr -d ' \r'; }
# 꼭 있어야 하는 칸: 빈칸(붙여넣기 뒤 엔터가 한 번 더 들어간 경우)이면 세 번까지 다시 묻습니다
askv(){ local v i; for i in 1 2 3; do v=$(ask "$1"); [ -n "$v" ] && { printf '%s' "$v"; return; }; done; }
is_addr(){ printf '%s' "$1" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{2,5}$'; }
hint(){   # adb 가 낸 말을 보고 다음에 할 일 하나
  case "$1" in
    *[Ww]rong*|*password*|*"Failed to"*pair*) say "페어링 코드가 틀렸거나 시간이 지났어요. 시계의 「새 기기와 페어링」 화면을 닫았다 다시 열고 새 코드로 해 주세요." ;;
    *refused*) say "포트가 바뀌었을 수 있어요. 시계에서 무선 디버깅을 껐다 켜면 포트가 바뀝니다. 시계 화면의 지금 숫자로 다시 해 주세요." ;;
    *"No route"*|*unreachable*|*timed*|*timeout*) say "휴대폰과 시계가 같은 와이파이가 아니거나, 이 와이파이가 기기끼리 연결을 막고 있어요(회사·학교·카페 와이파이). 휴대폰 핫스팟을 켜고 시계를 거기에 연결한 뒤 다시 해 보세요." ;;
    *) say "시계에서 무선 디버깅을 껐다 켜고, 휴대폰과 시계가 같은 와이파이인지 확인한 뒤 다시 해 주세요." ;;
  esac
}

say "== 금연·금주노트 시계 앱 설치 =="
say "먼저 시계에서: 설정 > 개발자 옵션 > ADB 디버깅 켜기, 그 아래 무선 디버깅 켜기 (「이 네트워크에서 항상 허용」)."
say "개발자 옵션이 안 보이면: 설정 > 시스템 > 정보 > 버전 > 빌드 번호를 7번 누르세요 (시계마다 메뉴 이름이 조금 다를 수 있어요)."
say "휴대폰과 시계는 같은 와이파이에 있어야 해요."
say ""

# 1) adb 와 curl
if ! command -v adb >/dev/null 2>&1; then
  say "[1/5] adb 도구를 설치해요 (한 번만)…"
  pkg install -y android-tools curl >/dev/null 2>&1 || stop "adb 도구를 설치하지 못했어요." "Termux 에서 pkg update 를 한 번 한 뒤 다시 해 주세요."
else say "[1/5] adb 도구가 이미 있어요."; fi

# 2) 시계 APK
say "[2/5] 시계 앱 파일을 받아요…"
curl -fsSL -o "$APK" "$APK_URL" || stop "시계 앱 파일을 받지 못했어요." "휴대폰 인터넷이 되는지 확인하고 다시 해 주세요."
[ "$(stat -c %s "$APK" 2>/dev/null || echo 0)" -gt 100000 ] || stop "받은 파일이 너무 작아요." "잠시 뒤 다시 해 주세요."

# 3) 연결 (이미 페어링한 시계면 바로 됩니다)
adb start-server >/dev/null 2>&1
say ""
# 같은 와이파이에서 시계를 먼저 찾아봅니다 (adb mdns). 휴대폰에 따라 안 될 수 있어 못 찾으면 묻습니다
# found 서비스 [IP]: 하나만 찾았을 때만 그 주소. 여러 개(다른 기기)면 빈칸 → 사람에게 묻습니다 (Codex #140)
found(){ local a; a=$(adb mdns services 2>/dev/null | grep "$1" | grep -Eo '[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{2,5}' | sort -u)
  [ -n "${2:-}" ] && a=$(printf '%s\n' "$a" | grep "^$2:")
  [ "$(printf '%s\n' "$a" | grep -c .)" = 1 ] && printf '%s' "$a"; }
export ADB_MDNS_OPENSCREEN=1; adb kill-server >/dev/null 2>&1; adb start-server >/dev/null 2>&1; sleep 2
C=$(found _adb-tls-connect)
if [ -n "$C" ]; then
  say "[3/5] 같은 와이파이에서 시계를 찾았어요: $C"
  y=$(ask "      시계 무선 디버깅 화면의 「IP 주소 및 포트」와 같으면 엔터, 다르면 시계 숫자를 넣어 주세요 → ")
  [ -n "$y" ] && C="$y"
else
  say "[3/5] 시계의 「무선 디버깅」 첫 화면에 보이는 「IP 주소 및 포트」를 넣어 주세요."
  C=$(askv "      예: 192.168.0.23:41235 → ")
fi
is_addr "$C" || stop "주소 모양이 달라요 ($C)." "숫자.숫자.숫자.숫자:포트 모양으로, 시계 무선 디버깅 첫 화면의 숫자를 넣어 주세요."
out=$(adb connect "$C" 2>&1)
state=$(adb -s "$C" get-state 2>/dev/null)
if [ "$state" != "device" ]; then
  say "      이 휴대폰과 아직 페어링이 안 됐어요. 한 번만 페어링해요."
  say ""
  say "[4/5] 시계에서 무선 디버깅 > 「새 기기와 페어링」을 누르면 코드와 주소가 나와요."
  P=$(found _adb-tls-pairing "${C%:*}")   # 고른 시계와 같은 IP 의 페어링 주소만
  if [ -n "$P" ]; then
    say "      페어링 주소를 찾았어요: $P"
    y=$(ask "      「새 기기와 페어링」 화면의 「IP 주소 및 포트」와 같으면 엔터, 다르면 그 숫자를 넣어 주세요 → ")
    [ -n "$y" ] && P="$y"
  else P=$(askv "      그 화면의 「IP 주소 및 포트」 → "); fi
  is_addr "$P" || stop "주소 모양이 달라요 ($P)." "「새 기기와 페어링」 화면의 주소를 넣어 주세요 (첫 화면 주소와 포트가 달라요)."
  K=$(askv "      그 화면의 「Wi-Fi 페어링 코드」 6자리 → ")
  printf '%s' "$K" | grep -Eq '^[0-9]{6}$' || stop "코드는 숫자 6자리예요." "「새 기기와 페어링」 화면의 코드를 다시 넣어 주세요."
  pout=$(adb pair "$P" "$K" 2>&1)
  case "$pout" in *Successfully*) say "      페어링됐어요." ;; *) say "      페어링 실패: $pout"; hint "$pout"; exit 1 ;; esac
  out=$(adb connect "$C" 2>&1)
  state=$(adb -s "$C" get-state 2>/dev/null)
  [ "$state" = "device" ] || { say "      연결 실패: $out"; hint "$out"; exit 1; }
else say "[4/5] 이미 페어링된 시계라 바로 연결했어요."; fi

# 5) 설치하고 열기
say ""
say "[5/5] 시계에 설치해요 (1분쯤 걸릴 수 있어요)…"
iout=$(adb -s "$C" install -r "$APK" 2>&1)
case "$iout" in
  *Success*) ;;
  *UPDATE_INCOMPATIBLE*|*SIGNATURES*) stop "시계에 서명이 다른 옛 시계 앱이 있어요." "시계에서 「금연·금주노트 시계」 앱을 지우고 다시 해 주세요." ;;
  *INSUFFICIENT_STORAGE*) stop "시계 저장 공간이 모자라요." "시계에서 안 쓰는 앱을 지우고 다시 해 주세요." ;;
  *) say "설치 실패: $iout"; hint "$iout"; exit 1 ;;
esac
adb -s "$C" shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
say ""
say "다 됐어요. 시계에 앱이 열렸어요."
say "시계에서 「켜기」 → 활동 인식 허용, 휴대폰 「금주노트」 아이콘 > 도움 탭 > 「시계가 보내면 물어보기」를 켜 주세요."
adb disconnect "$C" >/dev/null 2>&1
exit 0
