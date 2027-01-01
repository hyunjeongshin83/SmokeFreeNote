#!/data/data/com.termux/files/usr/bin/bash
# wear — 픽셀 워치(금연·금주노트 시계 앱)를 휴대폰 Termux 에서 다시 잇고, 1분 손 움직임 시험을 하는 한 단어 명령.
# 한 번만 설치 (Termux 에 한 줄):
#   curl -fsSLo "$PREFIX/bin/wear" https://raw.githubusercontent.com/hyunjeongshin83/SmokeFreeNote/main/tools/wear.sh && chmod +x "$PREFIX/bin/wear" && wear
# 그 뒤로는:
#   wear        와이파이가 바뀌어도 시계에 다시 잇기 (이미 이어져 있으면 바로 끝)
#   wear test   이어진 시계에서 1분 손 움직임 시험 (시계 앱에서 「켜기」 먼저)
#   wear install  시계 앱을 최신 시험판으로 다시 깔고 열기
#   wear collect  60초마다 시계의 마지막 2분을 읽어 $HOME/wear-data 에 이어 붙이기 (멈출 때 Ctrl+C) — 윈도우 tools/wear-collect.ps1 과 같은 방식
#   wear phone    이 휴대폰의 와이파이·통신사 신호 세기, 블루투스 켜짐·연결, 배터리 전류·전압·온도를 1분마다 적기 (원하면 본인 서버로도) — docs/WEAR-CLOUD.md
#   wear summary  모은 기록을 5분 칸으로 정리 (표본·흔들림·팔 든 각도·맥박)
# 시험한 기기: 휴대폰 갤럭시 Z 플립4 + 픽셀 워치 5 (2026-12-25, 사용자 실제 실행). 휴대폰 핫스팟으로 이은 경우는 아직 시험하지 못했습니다.
# 블루투스만으로는 안 됩니다: Wear OS 3 부터 블루투스 디버깅이 없습니다. 휴대폰과 시계가 같은 와이파이(또는 휴대폰 핫스팟)에 있어야 합니다.
# 기억하는 것: 마지막으로 이은 시계 IP 하나 ($HOME/.wear_last). 페어링 코드·계정·위치·기기 번호는 적어 두지 않습니다.
# 시험 자료는 이 휴대폰 안($HOME/wear_test.csv · 맥박은 wear_test_hr.csv)에만 남고 어디로도 보내지 않습니다. 결과는 측정값과 동작 횟수뿐이고 판정하지 않습니다.
set -u
PKG="kr.medit.smokefreenote"
LAST="$HOME/.wear_last"
OUT="$HOME/wear_test.csv"
HR_OUT="$HOME/wear_test_hr.csv"
DET_URL="https://raw.githubusercontent.com/hyunjeongshin83/NonAlcoholNote/main/wristgesture.js"
SECS="${WEAR_TEST_SECS:-60}"
{ exec 3< "${WEAR_TTY:-/dev/tty}"; } 2>/dev/null || exec 3<&0
say(){ printf '%s\n' "$*"; }
stop(){ say ""; say "멈췄어요: $1"; say "다음에 할 일: $2"; exit 1; }
ask(){ local v; printf '%s' "$1" >&2; IFS= read -r v <&3 || v=""; printf '%s' "$v" | tr -d ' \r'; }
is_ip(){ printf '%s' "$1" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$'; }
is_addr(){ printf '%s' "$1" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{2,5}$'; }

# 주소 묻기: 빈칸·틀린 모양이면 다시 묻습니다 (다섯 번까지). 지난 IP 가 있으면 포트만 넣어도 됩니다
ask_addr(){   # $1 화면 이름, $2 기본 IP
  local v i
  for i in 1 2 3 4 5; do
    if [ -n "$2" ]; then v=$(ask "      $1 화면의 「IP 주소 및 포트」 (IP 가 $2 그대로면 포트 숫자만) → ")
    else v=$(ask "      $1 화면의 「IP 주소 및 포트」 (예: 192.168.0.23:41235) → "); fi
    case "$v" in *:*) ;; [0-9]*) [ -n "$2" ] && v="$2:$v" ;; esac
    if is_addr "$v"; then printf '%s' "$v"; return 0; fi
    say "      모양이 달라요. 숫자.숫자.숫자.숫자:포트 모양이거나, 포트 숫자만 넣어 주세요." >&2
  done
  return 1
}
dev_ok(){ [ "$(adb -s "$1" get-state 2>/dev/null)" = device ]; }
hint(){
  case "$1" in
    *refused*) say "포트가 바뀌었을 수 있어요. 시계 무선 디버깅 첫 화면의 지금 숫자로 다시 해 주세요." ;;
    *"No route"*|*unreachable*|*timed*|*timeout*) say "휴대폰과 시계가 같은 와이파이가 아니거나, 이 와이파이가 기기끼리 연결을 막아요. 휴대폰 핫스팟을 켜고 시계를 거기에 이은 뒤 다시 해 보세요." ;;
    *) say "시계 무선 디버깅을 껐다 켜고, 같은 와이파이인지 확인한 뒤 다시 해 주세요." ;;
  esac
}

# 잇기: 이미 이어졌으면 그 주소를 돌려줍니다
connect(){
  command -v adb >/dev/null 2>&1 || { say "[잇기] adb 도구를 설치해요 (한 번만)…"; pkg install -y android-tools >/dev/null 2>&1 || stop "adb 도구를 설치하지 못했어요." "pkg update 를 한 번 한 뒤 다시 해 주세요."; }
  local ip="" A out P K
  [ -f "$LAST" ] && ip=$(head -1 "$LAST" | tr -d ' \r') && is_ip "$ip" || ip=""
  # 지난 시계 IP 로 이미 이어진 것이 있으면 그대로
  if [ -n "$ip" ]; then
    A=$(adb devices 2>/dev/null | awk -v p="$ip:" 'NR>1 && index($1,p)==1 && $2=="device"{print $1; exit}')
    if [ -n "$A" ] && dev_ok "$A"; then CONN="$A"; say "[잇기] 이미 이어져 있어요."; return 0; fi
    # 지난 시계 IP 의 끊긴 연결만 정리 (다른 기기는 건드리지 않음)
    adb devices 2>/dev/null | awk -v p="$ip:" 'NR>1 && index($1,p)==1 && $2!="device"{print $1}' | while read -r x; do adb disconnect "$x" >/dev/null 2>&1; done
  fi
  # 자동 찾기 (하나만 보일 때만 씁니다)
  export ADB_MDNS_OPENSCREEN=1
  adb kill-server >/dev/null 2>&1; adb start-server >/dev/null 2>&1; sleep 3
  A=$(adb mdns services 2>/dev/null | grep _adb-tls-connect | grep -Eo '[0-9]{1,3}(\.[0-9]{1,3}){3}:[0-9]{2,5}' | sort -u)
  [ "$(printf '%s\n' "$A" | grep -c .)" = 1 ] || A=""
  if [ -n "$A" ] && [ -n "$ip" ] && [ "${A%:*}" = "$ip" ]; then say "[잇기] 시계를 찾았어요."
  elif [ -n "$A" ]; then   # 지난 시계 IP 가 아니면(새 와이파이 · 다른 기기일 수 있음) 사람에게 확인받습니다 (Codex #143)
    say "[잇기] 같은 와이파이에서 무선 디버깅 기기를 찾았어요: $A"
    y=$(ask "      시계 무선 디버깅 첫 화면의 「IP 주소 및 포트」와 같으면 엔터, 다르면 시계 숫자를 넣어 주세요 → ")
    if [ -n "$y" ]; then
      case "$y" in *:*) ;; [0-9]*) y="${A%:*}:$y" ;; esac
      is_addr "$y" || y=$(ask_addr "무선 디버깅 첫" "${A%:*}") || stop "주소를 받지 못했어요." "시계 무선 디버깅 첫 화면 맨 위의 숫자를 넣어 주세요."
      A="$y"
    fi
  else
    say "[잇기] 시계에서 설정 > 개발자 옵션 > 무선 디버깅을 열어 주세요. 「새 기기와 페어링」은 아직 누르지 마세요."
    A=$(ask_addr "무선 디버깅 첫" "$ip") || stop "주소를 받지 못했어요." "시계 무선 디버깅 첫 화면 맨 위의 숫자를 넣어 주세요."
  fi
  out=$(adb connect "$A" 2>&1)
  for i in 1 2; do   # 포트가 틀렸으면(거절) 끝내지 않고 두 번까지 다시 묻습니다
    dev_ok "$A" && break
    case "$out" in *refused*) ;; *) break ;; esac
    adb disconnect "$A" >/dev/null 2>&1
    say "      이 주소는 시계가 받지 않아요. 「새 기기와 페어링」 화면이 아니라 무선 디버깅 첫 화면 맨 위 숫자인지 봐 주세요." >&2
    A=$(ask_addr "무선 디버깅 첫" "${A%:*}") || break
    out=$(adb connect "$A" 2>&1)
  done
  if ! dev_ok "$A"; then
    adb disconnect "$A" >/dev/null 2>&1
    case "$out" in *refused*|*"No route"*|*unreachable*|*timed*|*timeout*) say "      연결 실패: $out"; hint "$out"; exit 1 ;; esac
    say "[잇기] 이 휴대폰과 페어링이 필요해요. 시계에서 「새 기기와 페어링」을 누르세요 (그 화면은 켜 둔 채로)."
    P=$(ask_addr "「새 기기와 페어링」" "${A%:*}") || stop "페어링 주소를 받지 못했어요." "「새 기기와 페어링」 화면의 숫자를 넣어 주세요."
    for i in 1 2 3; do K=$(ask "      그 화면의 「Wi-Fi 페어링 코드」 6자리 → "); printf '%s' "$K" | grep -Eq '^[0-9]{6}$' && break; say "      6자리 숫자를 넣어 주세요." >&2; K=""; done
    [ -n "$K" ] || stop "페어링 코드를 받지 못했어요." "시계 화면의 6자리를 넣어 주세요."
    out=$(adb pair "$P" "$K" 2>&1); printf '%s' "$out" | grep -qi "success" || { say "      페어링 실패: $out"; say "코드가 틀렸거나 시간이 지났어요. 페어링 화면을 다시 열고 새 코드로 해 주세요."; exit 1; }
    say "      페어링됐어요. 페어링 화면을 닫고 첫 화면으로 돌아가 주세요."
    out=$(adb connect "$A" 2>&1)
    dev_ok "$A" || { say "      연결 실패: $out"; hint "$out"; exit 1; }
  fi
  printf '%s\n' "${A%:*}" > "$LAST"
  CONN="$A"; say "[잇기] 연결됐어요."
  case "${A%:*}" in 192.168.43.*|192.168.49.*|10.*) ;; *) say "      공용 와이파이라면 다 쓴 뒤 시계에서 무선 디버깅을 꺼 주세요." ;; esac
}

run_test(){
  local D="$CONN"
  adb -s "$D" shell dumpsys activity services "$PKG" 2>/dev/null | grep -q SenseService \
    || stop "시계 앱이 손 움직임을 모으고 있지 않아요." "시계에서 금연·금주노트 앱을 열고 「켜기」를 누른 뒤 wear test 를 다시 해 주세요."
  adb -s "$D" shell run-as "$PKG" id >/dev/null 2>&1 \
    || stop "시계 앱 파일을 읽을 수 없어요." "시계 앱을 최신 시험판으로 다시 깔아 주세요 (설치 줄 한 번)."
  say "[시험] 시계 앱이 모으는 중이에요. 시계를 찬 손으로 아래 순서대로 해 주세요."
  T0=$(date +%s)
  cue(){ say "      $(( $(date +%s) - T0 ))초: $1"; }
  if [ "$SECS" -ge 60 ]; then
    cue "가만히 앉아 손을 무릎에 두세요 (15초)"; sleep 15
    for i in 1 2 3 4; do cue "컵을 입에 가져가 2초 대고 내리기 ($i/4, 10초에 한 번)"; sleep 10; done
    cue "일어나서 걸어 보세요 (10초)"; sleep 10
    cue "끝. 시계가 마지막 묶음을 보낼 때까지 12초 기다려요"; sleep 12
    T1=$(( T0 + 65 ))
  else sleep "$SECS"; T1=$(date +%s); fi
  # 시계는 10초 묶음으로 보내 마지막 몇 초가 늦게 올 수 있어요 — 끝 시각까지 들어올 때까지 30초 안에서 기다림 (Codex #143)
  for i in $(seq 1 10); do
    adb -s "$D" shell run-as "$PKG" cat files/test_last.csv > "$OUT" 2>/dev/null
    last=$(tail -1 "$OUT" 2>/dev/null | cut -d, -f1); case "$last" in ''|*[!0-9]*) last=0 ;; esac
    [ "$last" -ge $(( T1 * 1000 )) ] && break
    [ "$i" = 1 ] && say "      시계가 마지막 묶음을 보내는 중이에요…"
    sleep 3
  done
  [ "${last:-0}" -ge $(( T1 * 1000 )) ] || say "      마지막 몇 초는 아직 오지 않아 빼고 계산했어요."
  N=$(awk -F, -v a=$(( T0 * 1000 )) -v b=$(( T1 * 1000 )) 'NR>1 && $1>=a && $1<=b' "$OUT" | wc -l)
  [ "$N" -gt 0 ] || stop "이 1분 동안의 자료가 시계 파일에 없어요." "시계 앱에서 「켜기」를 껐다 켜고, 화면을 켠 채로 다시 해 주세요."
  say "[결과] 이 휴대폰 안에서 계산했어요."
  say "구간      표본  초당   흔들림  팔 든 각도(평균·최대)"
  awk -F, -v a=$(( T0 * 1000 )) -v b=$(( T1 * 1000 )) '
    NR>1 && $1>=a && $1<=b {
      k=int(($1-a)/10000); n[k]++; m=sqrt($2*$2+$3*$3+$4*$4); s[k]+=m; q[k]+=m*m
      e=atan2(($2<0?-$2:$2), sqrt($3*$3+$4*$4))*57.2958; es[k]+=e; if(e>em[k]) em[k]=e; if(k>K) K=k }
    END { L=(b-a)/1000; for(k=0;k<=K;k++) if(n[k]) { e2=k*10+10; if(e2>L) e2=L; w=e2-k*10; if(w<=0) w=10; mu=s[k]/n[k]; v=q[k]/n[k]-mu*mu; if(v<0)v=0; printf "%3d~%3d초  %4d  %4.1f   %5.2f   %3.0f° · %3.0f°\n", k*10, e2, n[k], n[k]/w, sqrt(v), es[k]/n[k], em[k] } }' "$OUT"   # 마지막 구간은 실제 길이로 나눔 (Codex #143)
  # 맥박 (시험판 · 시계에서 신체 센서를 허용했을 때만 생김) — 숫자만 보입니다
  adb -s "$D" shell run-as "$PKG" cat files/test_hr.csv > "$HR_OUT" 2>/dev/null
  if awk -F, -v a=$(( T0 * 1000 )) -v b=$(( T1 * 1000 )) 'NR>1 && $1>=a && $1<=b {f=1} END{exit !f}' "$HR_OUT" 2>/dev/null; then
    say "구간      맥박(평균 · 가장 낮음~높음, 번/분)"
    awk -F, -v a=$(( T0 * 1000 )) -v b=$(( T1 * 1000 )) '
      NR>1 && $1>=a && $1<=b { k=int(($1-a)/10000); n[k]++; s[k]+=$2; if(!(k in lo)||$2<lo[k]) lo[k]=$2; if($2>hi[k]) hi[k]=$2; if(k>K) K=k }
      END { L=(b-a)/1000; for(k=0;k<=K;k++) if(n[k]) { e2=k*10+10; if(e2>L) e2=L; printf "%3d~%3d초  %3.0f · %d~%d\n", k*10, e2, s[k]/n[k], lo[k], hi[k] } }' "$HR_OUT"
  else say "맥박: 이번에는 값이 없어요 (시계에서 「신체 센서」를 허용하지 않았거나, 시계가 손목에 꼭 닿지 않았어요)."; fi
  command -v node >/dev/null 2>&1 || { say "      감지 코드를 돌릴 node 를 설치해요 (한 번만)…"; pkg install -y nodejs >/dev/null 2>&1; }
  if command -v node >/dev/null 2>&1 && curl -fsSL -o "$HOME/.wear_detector.js" "$DET_URL"; then
    node -e '
      const W = require(process.argv[1]); const fs = require("fs");
      const a = +process.argv[3], b = +process.argv[4];
      const s = fs.readFileSync(process.argv[2], "utf8").trim().split("\n").slice(1).map(l => l.split(",").map(Number))
        .filter(r => r[0] >= a && r[0] <= b).map(r => ({ t: r[0], ax: r[1], ay: r[2], az: r[3] }));
      const r = W.run(s, { minCount: 2, gapMax: 300, cooldown: 1800 });   // 금주노트 watchsense.js 와 같은 값
      const g = r.gestures.map(x => Math.round((x.t - a) / 1000) + "초");
      console.log("입에 가져가는 동작으로 잡힌 횟수: " + r.count + (g.length ? " (" + g.join(", ") + ")" : ""));
      console.log("「드셨나요?」를 물었을 횟수: " + r.candidates.length);
    ' "$HOME/.wear_detector.js" "$OUT" $(( T0 * 1000 )) $(( T1 * 1000 ))
  else say "      감지 코드를 돌리지 못했어요. 위 표만 붙여 주셔도 돼요."; fi
  say ""
  say "컵 동작은 15·25·35·45초쯤 4번 했어요. 위 결과를 그대로 복사해 붙여 주세요. 자료 파일은 이 휴대폰 안에만 있어요."
}

install_app(){
  local f="$HOME/smokefreenote-wear.apk" out
  say "[설치] 시계 앱 최신 시험판을 받아요…"
  curl -fsSL -o "$f" "https://github.com/hyunjeongshin83/SmokeFreeNote/releases/download/apk-latest/smokefreenote-wear-debug.apk" || stop "시계 앱 파일을 받지 못했어요." "휴대폰 인터넷이 되는지 확인하고 다시 해 주세요."
  out=$(adb -s "$CONN" install -r "$f" 2>&1)
  printf '%s' "$out" | grep -q Success || { say "      설치 실패: $(printf '%s' "$out" | tail -1)"; stop "시계 앱을 깔지 못했어요." "시계 저장 공간을 확인하거나, 시계에서 「금연·금주노트 시계」를 지운 뒤 wear install 을 다시 해 주세요."; }
  adb -s "$CONN" shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
  say "[설치] 시계 앱을 깔고 열었어요. 시계에서 「켜기」를 누르면 wear test 를 할 수 있어요."
}

# ── 모으기 (wear collect) ───────────────────────────────────────────────
# 시계 시험판은 마지막 2분만 남깁니다. 60초마다 읽어, 이미 받은 시각 뒤의 줄만 날짜별 파일에 덧붙입니다.
# 기록은 이 휴대폰의 $HOME/wear-data 에만 둡니다. 25번/초라 하루 종일 모으면 손 움직임만 70MB 쯤 됩니다.
DATA="${WEAR_DATA:-$HOME/wear-data}"
last_t(){   # $1 acc|hr — 기록된 마지막 시각 (덧붙인 뒤 멈췄어도 같은 줄이 두 번 들어가지 않게)
  local f t newest=1
  for f in $(ls "$DATA"/"$1"-*.csv 2>/dev/null | sort -r); do
    # 쓰다 끊겨 줄바꿈 없이 끝난 마지막 줄은 지웁니다 — 시계의 2분 창이 그 줄을 다시 줍니다 (Codex #156)
    [ "$newest" = 1 ] && [ -s "$f" ] && [ -n "$(tail -c1 "$f")" ] && sed -i '$d' "$f"
    newest=0
    # 머리줄만 있는 새 날짜 파일이면 그 앞 날짜 파일에서 찾습니다 (Codex #156)
    t=$(tail -5 "$f" | awk -F, '$1 ~ /^[0-9]+$/ {t=$1} END {print (t ? t : 0)}')
    [ "$t" != 0 ] && { echo "$t"; return; }
  done
  echo 0
}
day_of(){ date -d "@$(( $1 / 1000 ))" +%F; }
append_new(){   # $1 받은 파일, $2 acc|hr, $3 머리줄, $4 지난 시각 → 새 마지막 시각을 출력 (쓰기 실패면 1)
  local src="$1" pre="$2" head="$3" last="$4" new first lastn d1 d2 cut
  new=$(mktemp) || return 1
  awk -F, -v l="$last" '$1 ~ /^[0-9]+$/ && $1+0 > l+0' "$src" | sort -t, -k1,1n -u > "$new"
  if [ ! -s "$new" ]; then rm -f "$new"; echo "$last"; return 0; fi
  first=$(head -1 "$new" | cut -d, -f1); lastn=$(tail -1 "$new" | cut -d, -f1)
  d1=$(day_of "$first"); d2=$(day_of "$lastn")
  if [ "$d1" = "$d2" ]; then
    [ -f "$DATA/$pre-$d1.csv" ] || printf '%s\n' "$head" > "$DATA/$pre-$d1.csv" || { rm -f "$new"; return 1; }
    cat "$new" >> "$DATA/$pre-$d1.csv" || { rm -f "$new"; return 1; }
  else   # 자정을 넘긴 묶음: 앞 날짜부터 씁니다
    cut=$(( $(date -d "$d2 00:00" +%s) * 1000 ))
    [ -f "$DATA/$pre-$d1.csv" ] || printf '%s\n' "$head" > "$DATA/$pre-$d1.csv" || { rm -f "$new"; return 1; }
    awk -F, -v c="$cut" '$1+0 < c+0' "$new" >> "$DATA/$pre-$d1.csv" || { rm -f "$new"; return 1; }
    [ -f "$DATA/$pre-$d2.csv" ] || printf '%s\n' "$head" > "$DATA/$pre-$d2.csv" || { rm -f "$new"; return 1; }
    awk -F, -v c="$cut" '$1+0 >= c+0' "$new" >> "$DATA/$pre-$d2.csv" || { rm -f "$new"; return 1; }
  fi
  rm -f "$new"
  if [ "$last" -gt 0 ] && [ $(( first - last )) -gt 5000 ]; then
    [ -f "$DATA/gaps.csv" ] || printf 'from,to,seconds\n' > "$DATA/gaps.csv"
    printf '%s,%s,%s\n' "$last" "$first" $(( (first - last) / 1000 )) >> "$DATA/gaps.csv"
  fi
  echo "$lastn"
}
run_collect(){
  local D="$CONN" iv="${WEAR_INTERVAL:-60}" n0 n1 la lh tmp tmh got fails=0 total=0 i=0
  mkdir -p "$DATA" || stop "$DATA 폴더를 만들지 못했어요." "휴대폰 저장 공간을 확인해 주세요."
  adb -s "$D" shell run-as "$PKG" id >/dev/null 2>&1 \
    || stop "시계 앱 파일을 읽을 수 없어요 (옛 판이거나 앱이 없음)." "wear install 로 시계 앱 시험판을 먼저 깔아 주세요."
  adb -s "$D" shell dumpsys activity services "$PKG" 2>/dev/null | grep -q SenseService \
    || stop "시계 앱이 모으고 있지 않아요." "시계에서 금연·금주노트 앱을 열고 「켜기」를 누른 뒤 wear collect 를 다시 해 주세요."
  la=$(last_t acc); lh=$(last_t hr)
  command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
  # 어떻게 끝나든(Ctrl+C · 쓰기 실패로 멈춤) Termux 를 깨워 둔 것을 풉니다 (Codex #156)
  trap 'command -v termux-wake-unlock >/dev/null 2>&1 && termux-wake-unlock' EXIT
  trap 'say ""; say "[끝] 이번에 손 움직임 $total 줄을 모았어요. 정리: wear summary"; exit 0' INT TERM
  tmp=$(mktemp); tmh=$(mktemp)
  say "[모으기] ${iv}초마다 시계에서 읽어 $DATA 에 덧붙여요. 화면이 꺼져도 돌도록 Termux 를 깨어 있게 했어요. 멈추려면 Ctrl+C."
  say "         기록은 이 휴대폰에만 있어요. 숫자만 모으고 판정하지 않아요."
  while :; do
    if adb -s "$D" exec-out run-as "$PKG" cat files/test_last.csv > "$tmp" 2>/dev/null && head -1 "$tmp" | grep -q '^t,'; then
      fails=0
      n0=$(wc -l < "$tmp")
      got=$(append_new "$tmp" acc "t,ax,ay,az" "$la") || stop "기록 파일에 쓰지 못했어요." "휴대폰 저장 공간을 확인하고 wear collect 를 다시 해 주세요. 이미 받은 줄은 그대로 있어요."
      n1=$(awk -F, -v a="$la" -v b="$got" 'NR>1 && $1+0>a+0 && $1+0<=b+0' "$tmp" | wc -l); la="$got"; total=$(( total + n1 ))
      hn=0
      if adb -s "$D" exec-out run-as "$PKG" cat files/test_hr.csv > "$tmh" 2>/dev/null && head -1 "$tmh" | grep -q '^t,'; then
        got=$(append_new "$tmh" hr "t,bpm" "$lh") || stop "기록 파일에 쓰지 못했어요." "휴대폰 저장 공간을 확인하고 wear collect 를 다시 해 주세요."
        hn=$(awk -F, -v a="$lh" -v b="$got" 'NR>1 && $1+0>a+0 && $1+0<=b+0' "$tmh" | wc -l); lh="$got"
      fi
      note=""; [ "$n0" -le 1 ] && note="  (시계 파일이 비었어요: 시계 화면이 꺼졌거나 「켜기」가 꺼졌을 수 있어요)"
      say "$(date +%H:%M:%S)  손 움직임 +${n1}줄  맥박 +${hn}줄$note"
    else
      fails=$(( fails + 1 ))
      say "$(date +%H:%M:%S)  시계를 읽지 못했어요 ($fails). 다시 이어 봐요."
      adb connect "$D" >/dev/null 2>&1
      [ "$fails" -eq 5 ] && say "      계속 안 되면 시계와 휴대폰이 같은 와이파이인지, 시계 무선 디버깅이 켜져 있는지 봐 주세요."
    fi
    i=$(( i + 1 )); [ -n "${WEAR_ROUNDS:-}" ] && [ "$i" -ge "$WEAR_ROUNDS" ] && kill -INT $$
    sleep "$iv"
  done
}
run_summary(){
  local f day off out
  ls "$DATA"/acc-*.csv >/dev/null 2>&1 || stop "$DATA 에 모은 기록이 없어요." "먼저 wear collect 를 돌려 주세요."
  for f in $(ls "$DATA"/acc-*.csv | sort); do
    day=$(basename "$f" .csv); day=${day#acc-}; out="$DATA/summary-$day.csv"
    awk -F, -v hf="$DATA/hr-$day.csv" '
      function lab(k,  c, v){ c="date -d @" (k*300) " +%H:%M"; c | getline v; close(c); return v }   # 그 시각의 시간대로 (서머타임·여행 · Codex #156)
      BEGIN { while ((getline l < hf) > 0) { split(l, p, ","); if (p[1] !~ /^[0-9]+$/) continue; k=int(p[1]/300000); hn[k]++; hs[k]+=p[2]; if(!(k in lo)||p[2]<lo[k]) lo[k]=p[2]; if(p[2]>hi[k]) hi[k]=p[2]; seen[k]=1 } }
      $1 ~ /^[0-9]+$/ { k=int($1/300000); seen[k]=1; n[k]++; m=sqrt($2*$2+$3*$3+$4*$4); s[k]+=m; q[k]+=m*m
        e=atan2(($2<0?-$2:$2), sqrt($3*$3+$4*$4))*57.2958; es[k]+=e; if(e>=60) up[k]++
        if(!(k in t0)||$1<t0[k]) t0[k]=$1; if($1>t1[k]) t1[k]=$1 }
      END { print "시작,끝,표본,초당표본,흔들림,팔든각도평균,팔60도이상비율,맥박평균,맥박최저,맥박최고"
        for (k in seen) ks[++c]=k+0
        for (i=2;i<=c;i++){ v=ks[i]; j=i-1; while(j>0 && ks[j]>v){ ks[j+1]=ks[j]; j-- } ks[j+1]=v }
        for (i=1;i<=c;i++){ k=ks[i]; r=""; sd=""; em=""; ur=""
          if (n[k]) { sp=(t1[k]-t0[k])/1000; if(sp<1) sp=1; mu=s[k]/n[k]; v=q[k]/n[k]-mu*mu; if(v<0)v=0
            r=sprintf("%.1f", n[k]/sp); sd=sprintf("%.2f", sqrt(v)); em=sprintf("%.0f", es[k]/n[k]); ur=sprintf("%.2f", up[k]/n[k]) }
          ha=""; hl=""; hh=""; if (hn[k]) { ha=sprintf("%.0f", hs[k]/hn[k]); hl=lo[k]; hh=hi[k] }
          printf "%s,%s,%d,%s,%s,%s,%s,%s,%s,%s\n", lab(k), lab(k+1), n[k], r, sd, em, ur, ha, hl, hh } }' "$f" > "$out" \
      || stop "정리 파일을 쓰지 못했어요." "휴대폰 저장 공간을 확인해 주세요."
    say "[정리] $day : $(( $(wc -l < "$out") - 1 ))칸 → $out"
    head -13 "$out" | sed 's/^/  /'
  done
  [ -f "$DATA/gaps.csv" ] && say "빈 구간 기록: $DATA/gaps.csv (와이파이가 끊겼던 때)"
  say "숫자만 정리했어요. 마셨는지·피곤한지 같은 판정은 하지 않아요."
}

# ── 휴대폰 신호 (wear phone) ─────────────────────────────────────────────
# 앱 없이, 이 휴대폰 자신의 무선 디버깅에 adb 로 붙어 읽기 명령만 씁니다 (시계 연결은 건드리지 않음).
# 숫자만 뽑습니다: 와이파이 이름·주소(SSID·BSSID), 기지국 번호, 블루투스 기기 이름·주소는 읽은 글에서 바로 버리고 적지도 보내지도 않습니다.
CLOUD="${WEAR_CLOUD_URL:-https://xaclqvveppvccdpebzsz.supabase.co/functions/v1/wear}"
PAGE="https://hyunjeongshin83.github.io/SmokeFreeNote/wear/"
PTOK="$HOME/.wear_phone_token"; PSENT="$HOME/.wear_phone_sent"
PHEAD="t,wifi_dbm,wifi_mbps,cell_dbm,cell_gen,bt_on,bt_link,ma,mv,temp,pct,charging"
ask_num(){ local v i; for i in 1 2 3; do v=$(ask "$1"); v="${v##*:}"; printf '%s' "$v" | grep -Eq "$2" && { printf '%s' "$v"; return 0; }; say "      숫자만 다시 넣어 주세요." >&2; done; return 1; }
phone_connect(){
  command -v adb >/dev/null 2>&1 || { say "[휴대폰] adb 도구를 설치해요 (한 번만)…"; pkg install -y android-tools >/dev/null 2>&1 || stop "adb 도구를 설치하지 못했어요." "pkg update 를 한 번 한 뒤 다시 해 주세요."; }
  local A P K out
  A=$(adb devices 2>/dev/null | awk 'NR>1 && index($1,"127.0.0.1:")==1 && $2=="device"{print $1; exit}')
  if [ -n "$A" ] && dev_ok "$A"; then PH="$A"; say "[휴대폰] 이미 이어져 있어요."; return 0; fi
  say "[휴대폰] 이 휴대폰의 설정 > 개발자 옵션 > 무선 디버깅을 켜세요. Termux 와 설정을 분할 화면으로 나란히 두면 편해요."
  A=$(ask_num "      무선 디버깅 첫 화면 「IP 주소 및 포트」에서 : 뒤의 숫자 → " '^[0-9]{4,5}$') || stop "포트를 받지 못했어요." "무선 디버깅 첫 화면의 : 뒤 숫자를 넣어 주세요."
  A="127.0.0.1:$A"; adb connect "$A" >/dev/null 2>&1
  if ! dev_ok "$A"; then
    adb disconnect "$A" >/dev/null 2>&1
    say "[휴대폰] 처음 한 번은 페어링이 필요해요. 「페어링 코드로 기기 페어링」을 누르고 그 창을 켜 둔 채로 넣어 주세요."
    P=$(ask_num "      그 창의 「IP 주소 및 포트」에서 : 뒤의 숫자 → " '^[0-9]{4,5}$') || stop "페어링 포트를 받지 못했어요." "wear phone 을 다시 해 주세요."
    K=$(ask_num "      그 창의 6자리 코드 → " '^[0-9]{6}$') || stop "페어링 코드를 받지 못했어요." "wear phone 을 다시 해 주세요."
    out=$(adb pair "127.0.0.1:$P" "$K" 2>&1); printf '%s' "$out" | grep -qi success || stop "페어링하지 못했어요." "페어링 창을 다시 열고 새 숫자로 wear phone 을 다시 해 주세요."
    adb connect "$A" >/dev/null 2>&1
    dev_ok "$A" || stop "페어링은 됐는데 연결하지 못했어요." "무선 디버깅 첫 화면의 숫자가 바뀌었는지 보고 wear phone 을 다시 해 주세요."
  fi
  PH="$A"; say "[휴대폰] 이어졌어요."
}
# 읽기 명령 네 가지. 필요한 줄만 휴대폰 안에서 골라 받고, 여기서 숫자만 남깁니다. 못 읽은 값은 빈칸
phone_read(){
  adb -s "$PH" shell 'echo "@maker $(getprop ro.product.manufacturer)"; cmd wifi status 2>/dev/null | grep "WifiInfo:"; dumpsys telephony.registry 2>/dev/null | grep "mSignalStrength="; dumpsys bluetooth_manager 2>/dev/null | grep -E "^ *(enabled|ConnectionState):"; dumpsys battery 2>/dev/null; echo "@now $(cmd battery get current_now 2>/dev/null | head -n1)"; echo "@sys $(cat /sys/class/power_supply/battery/current_now 2>/dev/null)"' 2>/dev/null </dev/null | tr -d '\r' | awk -v t="$1" '
    function val(s, re,  x){ if (!match(s, re)) return ""; x=substr(s, RSTART, RLENGTH); sub(/^[^0-9-]*/, "", x); return match(x, /^-?[0-9]+/) ? substr(x, RSTART, RLENGTH) : "" }
    function dbm(x){ return (x != "" && x+0 < 0 && x+0 >= -160) ? x+0 : "" }
    /^@maker/ { maker=tolower($2) }
    /WifiInfo:/ && wd=="" { s=$0; sub(/.*Supplicant state:/, "", s); wd=dbm(val(s, ", RSSI: -?[0-9]+")); if (wd!="" && wd<=-127) wd=""; if (wd!="") wm=val(s, ", Link speed: [0-9]+") }   # 이름이 든 앞부분은 버림
    /mSignalStrength=/ && cd=="" { n=dbm(val($0, "ssRsrp = -?[0-9]+")); l=dbm(val($0, " rsrp=-?[0-9]+")); if (n!="") { cd=n; cg=5 } else if (l!="") { cd=l; cg=4 } }
    /^ *enabled: / && be=="" { be=($2=="true")?1:0 }
    /^ *ConnectionState: / && bl=="" { bl=($2=="STATE_CONNECTED")?1:0 }
    /^ *level: [0-9]/ { pc=$2 }  /^ *voltage: [0-9]/ { mv=$2 }  /^ *temperature: -?[0-9]/ { te=$2/10 }
    /^ *status: [0-9]/ { ch=($2==2)?1:0 }   # 2 = 충전 중
    /^ *current now: *-?[0-9]/ { cu=val($0, ": *-?[0-9]+") }
    /^@now -?[0-9]+$/ && cu=="" { cu=$2 }  /^@sys -?[0-9]+$/ && cu=="" { cu=$2 }
    END {
      if (cu!="") { cu+=0; a=cu<0?-cu:cu; if (maker!="samsung" || a>20000) cu=sprintf("%.0f", cu/1000)+0; if (cu>12000 || cu<-12000) cu="" }   # 안드로이드는 µA, 삼성은 mA 로 주는 기종이 있음
      if (be==0) bl=0
      print t "," wd "," wm "," cd "," cg "," be "," bl "," cu "," mv "," te "," pc "," ch }'
}
jget(){ sed -n "s/.*\"$1\" *: *\"\{0,1\}\([A-Za-z0-9_]*\).*/\1/p"; }
phone_link(){   # 본인이 기록 화면에서 숫자를 넣어야 이 휴대폰이 보낼 수 있습니다
  [ -s "$PTOK" ] && return 0
  local y r code sec i st
  y=$(ask "[올리기] 본인 서버(일본 도쿄)에도 올릴까요? 이미 적어 둔 줄까지 숫자만 올라가고 본인 로그인으로만 보여요. 올리려면 y, 휴대폰에만 두려면 엔터 → ")
  case "$y" in y|Y|ㅛ|네|예) ;; *) return 1 ;; esac
  r=$(curl -sS -m 20 -H 'Content-Type: application/json' -d '{"action":"pair_start","label":"휴대폰 신호"}' "$CLOUD" 2>/dev/null)
  code=$(printf '%s' "$r" | jget code); sec=$(printf '%s' "$r" | jget secret)
  [ -n "$code" ] && [ -n "$sec" ] || { say "[올리기] 서버에 닿지 못했어요. 이번에는 휴대폰에만 모아요."; return 1; }
  say "[올리기] 크롬에서 아래 화면을 열어 로그인하고, 「기기 연결」에 이 숫자를 넣으세요 (10분 안에): $code"; say "         $PAGE"
  for i in $(seq 1 "${WEAR_PAIR_TRIES:-195}"); do
    sleep "${WEAR_PAIR_WAIT:-3}"
    r=$(printf '{"action":"pair_poll","secret":"%s"}' "$sec" | curl -sS -m 20 -H 'Content-Type: application/json' -d @- "$CLOUD" 2>/dev/null)
    st=$(printf '%s' "$r" | jget status)
    if [ "$st" = linked ]; then ( umask 077; printf 'Authorization: Bearer %s\n' "$(printf '%s' "$r" | jget token)" > "$PTOK" ); say "[올리기] 연결됐어요."; return 0; fi
    [ "$(printf '%s' "$r" | jget error)" = expired ] && break
  done
  say "[올리기] 시간이 지났어요. 이번에는 휴대폰에만 모아요. 다시 하려면 wear phone 을 한 번 더 하세요."; return 1
}
phone_send(){   # 아직 안 보낸 줄만 900줄씩. 서버가 받았다고 한 데까지만 표시하므로 끊겨도 이어집니다
  local last body code new n
  while :; do
    last=$(cat "$PSENT" 2>/dev/null); case "$last" in ''|*[!0-9]*) last=0 ;; esac
    body=$(cat $(ls "$DATA"/phone-*.csv 2>/dev/null | sort) /dev/null | awk -F, -v l="$last" 'NF==12 && $1 ~ /^[0-9]+$/ && $1+0>l+0 { if (n++>=900) exit; r=""; for (i=1;i<=12;i++) r=r (i>1?",":"") ($i ~ /^-?[0-9]+(\.[0-9]+)?$/ ? $i : "null"); printf "%s[%s]", (n>1?",":""), r }')
    [ -n "$body" ] || return 0
    new=$(printf '%s' "$body" | sed 's/.*\[//; s/,.*//')
    code=$(printf '{"action":"push_signal","rows":[%s]}' "$body" | curl -sS -m 30 -o /dev/null -w '%{http_code}' -H @"$PTOK" -H 'Content-Type: application/json' -d @- "$CLOUD" 2>/dev/null)
    case "$code" in
      200) printf '%s\n' "$new" > "$PSENT"; n=$(printf '%s' "$body" | tr -cd '[' | wc -c); say "$(date +%H:%M:%S)  서버로 ${n}줄 보냈어요." ;;
      401) rm -f "$PTOK"; UP=0; say "[올리기] 기록 화면에서 이 연결을 끊으셨어요. 이제 휴대폰에만 모아요."; return 1 ;;
      507) say "[올리기] 서버 자리가 찼어요. 기록 화면에서 오래된 기록을 지우면 이어서 보내요."; return 1 ;;
      *) return 1 ;;   # 끊김 → 다음 차례에 다시
    esac
  done
}
run_phone(){
  local iv="${WEAR_INTERVAL:-60}" i=0 now row f miss=0 total=0
  mkdir -p "$DATA" || stop "$DATA 폴더를 만들지 못했어요." "휴대폰 저장 공간을 확인해 주세요."
  UP=0; phone_link && UP=1
  command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
  trap 'command -v termux-wake-unlock >/dev/null 2>&1 && termux-wake-unlock' EXIT
  trap 'say ""; say "[끝] 이번에 ${total}줄을 모았어요. 다 쓰셨으면 휴대폰의 무선 디버깅을 꺼 주세요."; exit 0' INT TERM
  say "[모으기] ${iv}초마다 이 휴대폰의 신호 세기와 배터리 전류를 $DATA 에 적어요. 멈추려면 Ctrl+C."
  while :; do
    now=$(( $(date +%s) * 1000 )); row=$(phone_read "$now")
    if printf '%s' "$row" | cut -d, -f2- | grep -q '[0-9]'; then
      miss=0; f="$DATA/phone-$(day_of "$now").csv"
      [ -s "$f" ] || printf '%s\n' "$PHEAD" > "$f" || stop "기록 파일에 쓰지 못했어요." "휴대폰 저장 공간을 확인해 주세요."
      printf '%s\n' "$row" >> "$f" || stop "기록 파일에 쓰지 못했어요." "휴대폰 저장 공간을 확인해 주세요."
      total=$(( total + 1 ))
      printf '%s' "$row" | awk -F, -v h="$(date +%H:%M:%S)" '{ d="–"; printf "%s  와이파이 %s  통신사 %s  블루투스 %s  전류 %s  온도 %s\n", h, ($2==""?d:$2 "dBm"), ($4==""?d:$4 "dBm"), ($6==""?d:($6==0?"꺼짐":($7==1?"연결됨":"켜짐"))), ($8==""?d:$8 "mA"), ($10==""?d:$10 "°C") }'
    else
      miss=$(( miss + 1 )); say "$(date +%H:%M:%S)  휴대폰 값을 읽지 못했어요 ($miss). 다시 이어 봐요."
      adb connect "$PH" >/dev/null 2>&1
      [ "$miss" -eq 3 ] && say "      와이파이가 끊기면 무선 디버깅도 꺼져요. 다시 켠 뒤 Ctrl+C 로 멈추고 wear phone 을 해 주세요."
    fi
    i=$(( i + 1 )); [ "$UP" = 1 ] && { [ $(( i % ${WEAR_SEND_EVERY:-15} )) -eq 0 ] || [ "$i" = 1 ]; } && phone_send
    [ -n "${WEAR_ROUNDS:-}" ] && [ "$i" -ge "$WEAR_ROUNDS" ] && kill -INT $$
    sleep "$iv"
  done
}

CONN=""
case "${1:-}" in
  ""|connect) connect ;;
  test) connect; run_test ;;
  install) connect; install_app ;;
  collect) connect; run_collect ;;
  phone) phone_connect; run_phone ;;
  summary) run_summary ;;
  *) say "쓰는 법: wear (다시 잇기) · wear install (시계 앱 깔기) · wear test (1분 시험) · wear collect (계속 모으기) · wear phone (휴대폰 신호 적기) · wear summary (정리)"; exit 2 ;;
esac
