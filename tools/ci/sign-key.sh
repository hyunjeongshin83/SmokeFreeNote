#!/usr/bin/env bash
# Actions 비밀값 DEBUG_KEYSTORE_B64 를 안드로이드 디버그 키 파일로 풉니다. 쓰는 곳: .github/workflows/android-build.yml
#   KS=(비밀값) bash tools/ci/sign-key.sh ~/.android/debug.keystore android/signing-cert.sha256
# 키는 화면에 찍지 않습니다. 지문(SHA-256)은 비밀이 아닙니다.
set -euo pipefail
out=$1 want_file=$2
bad() { echo "::error::$1"; exit 1; }
want=$(grep -v '^#' "$want_file" 2>/dev/null | tr -d '[:space:]' || true)
if [ -z "${KS:-}" ]; then
  # 지문을 적은 뒤(등록이 끝난 뒤)에는, 공개하는 main 빌드가 다른 서명으로 나가지 않게 멈춥니다 (Sourcery #168)
  [ -z "${REQUIRE:-}" ] || [ -z "$want" ] || bad "DEBUG_KEYSTORE_B64 비밀값이 없어요. 서명이 달라지면 깔린 앱이 새 판을 거절하므로 공개하지 않아요 (docs/SIGN-KEY.md)"
  [ -n "${REQUIRE:-}" ] || { echo "시험 빌드라 서명 열쇠를 쓰지 않아요"; exit 0; }
  echo "::warning::DEBUG_KEYSTORE_B64 비밀값이 없어 이 빌드는 매번 다른 키로 서명됩니다 — 깔린 앱 위에 업데이트되지 않습니다 (docs/SIGN-KEY.md)"
  exit 0
fi
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
printf '%s' "$KS" | tr -d '[:space:]' | base64 -d > "$tmp/in.p12" 2>/dev/null || bad "DEBUG_KEYSTORE_B64 를 풀지 못했어요. 붙여 넣은 값이 잘렸을 수 있어요"
# 휴대폰 화면(wear/signkey.html)에서 만든 키는 PEM 이라 같은 꼴로 바꿉니다
if [ "$(head -c 10 "$tmp/in.p12" | tr -d '\0')" = "-----BEGIN" ]; then
  mv "$tmp/in.p12" "$tmp/in.pem"
  openssl pkcs12 -export -in "$tmp/in.pem" -out "$tmp/in.p12" -name androiddebugkey -passout pass:android >/dev/null 2>&1 || bad "DEBUG_KEYSTORE_B64 를 키로 읽지 못했어요. 붙여 넣은 값이 잘렸을 수 있어요"
fi
# 윈도우에서 만든 키는 이름이 제각각이라, 하나뿐인 개인 키를 안드로이드가 찾는 이름으로 옮깁니다
# (LC_ALL=C: 어느 언어에서도 PrivateKeyEntry 로 찍히게)
list=$(LC_ALL=C keytool -J-Duser.language=en -list -keystore "$tmp/in.p12" -storepass android 2>/dev/null) || bad "DEBUG_KEYSTORE_B64 를 키로 읽지 못했어요"
alias=$(printf '%s\n' "$list" | sed -n 's/, [A-Z][a-z]* [0-9]*, [0-9]*, PrivateKeyEntry.*$//p')
[ "$(printf '%s' "$alias" | grep -c .)" = 1 ] || bad "DEBUG_KEYSTORE_B64 안에 개인 키가 하나가 아니에요"
keytool -importkeystore -noprompt -srckeystore "$tmp/in.p12" -srcstorepass android -srcalias "$alias" \
  -destkeystore "$tmp/out.p12" -deststoretype PKCS12 -deststorepass android -destalias androiddebugkey >/dev/null 2>&1 || bad "키를 옮기지 못했어요"
got=$(keytool -J-Duser.language=en -list -v -keystore "$tmp/out.p12" -storepass android -alias androiddebugkey 2>/dev/null | sed -n 's/^[[:space:]]*SHA256: //p')
[ -n "$got" ] || bad "키의 지문을 읽지 못했어요"
if [ -z "$want" ]; then
  echo "::notice::서명 키 지문 $got — 이 값을 $want_file 에 적으면 다른 키가 들어올 때 빌드가 멈춥니다"
elif [ "$got" != "$want" ]; then
  bad "DEBUG_KEYSTORE_B64 의 지문이 다릅니다 (받은 값: $got)"
fi
mkdir -p "$(dirname "$out")"
mv "$tmp/out.p12" "$out"
echo "고정 서명 키 사용 · SHA256 ${got:0:11}…"
