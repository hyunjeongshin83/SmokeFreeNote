#!/usr/bin/env bash
# 윈도우에서 만든 열쇠($1/a.txt, $1/b.txt)를 tools/ci/sign-key.sh 로 풀어 빌드가 쓸 수 있는지 봅니다.
set -uo pipefail
here=$(cd "$(dirname "$0")" && pwd); d=$1; fail=0
no() { echo "FAIL $1"; fail=1; }
run() { KS="$1" bash "$here/../ci/sign-key.sh" "$2" "$3" 2>&1; }
echo '# 비어 있음' > "$d/none"
o=$(run "$(cat "$d/a.txt")" "$d/a1.ks" "$d/none"); echo "$o"
fp=$(echo "$o" | grep -oE '([0-9A-F]{2}:){31}[0-9A-F]{2}' | head -1); [ -n "$fp" ] || no "지문이 안 나옴"
echo "$o" | grep -qF "$(head -c 140 "$d/a.txt" | tail -c 40)" && no "열쇠가 로그에 나옴"
echo "$fp" > "$d/want"
run "$(fold -w 76 "$d/a.txt")" "$d/a2.ks" "$d/want" | grep -q '고정 서명 키 사용' || no "줄이 나뉜 같은 열쇠를 못 받음"
o=$(run "$(cat "$d/b.txt")" "$d/b.ks" "$d/want") && no "다른 열쇠를 받아들임"; [ -e "$d/b.ks" ] && no "다른 열쇠가 남음"
o=$(run "$(head -c 800 "$d/a.txt")" "$d/c.ks" "$d/want") && no "잘린 열쇠를 받아들임"
o=$(run "" "$d/e.ks" "$d/want") || no "시험 빌드가 비밀값이 없다고 멈춤"
o=$(REQUIRE=1 run "" "$d/e.ks" "$d/none") || no "등록 전 main 빌드가 멈춤"
o=$(REQUIRE=1 run "" "$d/e.ks" "$d/want") && no "등록 뒤 비밀값이 없는데 main 빌드가 지나감"
[ -e "$d/e.ks" ] && no "비밀값이 없는데 열쇠 파일이 생김"
# 안드로이드 Gradle 이 찾는 이름·비밀번호로 두 번 서명해 같은 인증서인지
for n in 1 2; do
  (cd "$d" && echo "$n" > f$n && jar cf t$n.jar f$n && jarsigner -keystore a$n.ks -storepass android -keypass android t$n.jar androiddebugkey >/dev/null) || no "서명 실패 $n"
  f=$(keytool -J-Duser.language=en -printcert -jarfile "$d/t$n.jar" 2>/dev/null | sed -n 's/^[[:space:]]*SHA256: //p' | head -1); [ "$f" = "$fp" ] || no "서명한 지문이 다름 $n: $f"
done
[ $fail = 0 ] && echo '이상 없음'; exit $fail
