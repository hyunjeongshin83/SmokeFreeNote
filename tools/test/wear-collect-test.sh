#!/bin/bash
# wear.sh collect · summary 시험 (가짜 adb). 모으기 → 겹침·틈 → 다시 시작 → 읽기 전용 → 정리.
set -u
here=$(cd "$(dirname "$0")" && pwd); W="$here/../wear.sh"
work=$(mktemp -d); bin="$work/bin"; mkdir -p "$bin" "$work/h"
cp "$here/fakeadb" "$bin/adb"; chmod +x "$bin/adb"
export HOME="$work/h" PATH="$bin:$PATH" WEAR_TTY=/dev/null
echo 10.0.0.5 > "$HOME/.wear_last"
fail=0; f() { echo "FAIL $*"; fail=$((fail+1)); }
WEAR_INTERVAL=5 WEAR_ROUNDS=6 timeout 90 bash "$W" collect | tail -4
acc=$(ls "$HOME"/wear-data/acc-*.csv 2>/dev/null | tail -1); [ -n "$acc" ] || { echo "FAIL 손 움직임 파일 없음"; exit 1; }
ts() { cat "$HOME"/wear-data/acc-*.csv | grep -E '^[0-9]' | cut -d, -f1; }
n1=$(ts | wc -l); d1=$(ts | sort | uniq -d | wc -l); g1=$(ts | sort -n | awk 'NR>1{g=$1-p; if(g>m)m=g}{p=$1}END{print m+0}')
echo "손 움직임 줄 $n1 · 겹친 줄 $d1 · 가장 큰 틈 ${g1}ms"
[ "$d1" = 0 ] || f "같은 시각 줄이 두 번"; [ "$g1" -le 60 ] || f "줄 사이가 비었음"; [ "$n1" -ge 3500 ] || f "줄이 너무 적음"
ls "$HOME"/wear-data/hr-*.csv >/dev/null 2>&1 || f "맥박 파일 없음"
WEAR_INTERVAL=3 WEAR_ROUNDS=2 timeout 60 bash "$W" collect >/dev/null
n2=$(ts | wc -l); d2=$(ts | sort | uniq -d | wc -l); echo "다시 시작 뒤 줄 $n2 · 겹친 줄 $d2"
[ "$d2" = 0 ] || f "다시 시작하면 겹침"; [ "$n2" -gt "$n1" ] || f "다시 시작 뒤 새 줄 없음"
# 쓰다 끊긴 마지막 줄(줄바꿈 없음)이 있어도 다시 시작하면 깨진 줄이 없어야 함 (Codex #156)
printf '%s' "$(( $(tail -1 "$acc" | cut -d, -f1) + 7 )),1.2" >> "$acc"
WEAR_INTERVAL=3 WEAR_ROUNDS=1 timeout 60 bash "$W" collect >/dev/null
bad=$(grep -vcE '^(t,ax,ay,az|[0-9]+,-?[0-9.]+,-?[0-9.]+,-?[0-9.]+)$' "$acc"); echo "끊긴 줄 뒤 깨진 줄 $bad"
[ "$bad" = 0 ] || f "끊긴 줄 뒤 깨진 줄이 있음"
n2=$(ts | wc -l)
if [ "$(id -u)" != 0 ]; then
  chmod a-w "$acc"; WEAR_INTERVAL=3 WEAR_ROUNDS=2 timeout 60 bash "$W" collect > "$work/ro.txt"; ro=$?; chmod u+w "$acc"
  echo "읽기 전용 때 끝 코드 $ro"; [ "$ro" != 0 ] || f "쓰기 실패인데 멈추지 않음"
  n3=$(ts | wc -l); [ "$n3" = "$n2" ] || f "쓰기 실패인데 줄이 늘었음"
else echo "(root 라 읽기 전용 시험은 건너뜀)"; fi
# 머리줄만 있는 새 날짜 파일이 가장 늦어도 그 앞 파일의 마지막 시각에서 이어야 함 (Codex #156)
printf 't,ax,ay,az\n' > "$HOME/wear-data/acc-2099-12-31.csv"
WEAR_INTERVAL=3 WEAR_ROUNDS=1 timeout 60 bash "$W" collect >/dev/null
d4=$(ts | sort | uniq -d | wc -l); echo "빈 새 날짜 파일 뒤 겹친 줄 $d4"
[ "$d4" = 0 ] || f "빈 새 날짜 파일 뒤 겹침"
mv "$HOME/wear-data/acc-2099-12-31.csv" "$HOME/wear-data/empty-day.txt"   # 정리는 실제 날짜로
timeout 60 bash "$W" summary | head -5
s=$(ls "$HOME"/wear-data/summary-*.csv 2>/dev/null | tail -1); [ -n "$s" ] || f "정리 파일 없음"
[ -n "$s" ] && { head -1 "$s" | grep -q 맥박평균 || f "머리줄"; tail -n +2 "$s" | cut -d, -f8 | grep -qE '^[0-9]+$' || f "맥박 평균 빈칸"; }
[ "$fail" = 0 ] && echo "이상 없음" || { echo "실패 $fail"; exit 1; }
