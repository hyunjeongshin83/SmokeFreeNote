#!/bin/bash
# wear.sh phone 시험 (가짜 adb · 가짜 서버). 숫자 뽑기 → 이름·주소가 안 남는지 → 올리기 · 끊김 뒤 이어 보내기 · 끊기.
set -u
here=$(cd "$(dirname "$0")" && pwd); W="$here/../wear.sh"
work=$(mktemp -d); mkdir -p "$work/bin" "$work/h"; export HOME="$work/h" PATH="$work/bin:$PATH" FAKE="$work"
fail=0; f(){ echo "FAIL $*"; fail=$((fail+1)); }
cat > "$work/bin/adb" <<'A'
#!/bin/bash
case "$*" in
  devices) echo "List of devices attached"; [ -f "$FAKE/on" ] && printf '127.0.0.1:40001\tdevice\n'; exit 0 ;;
  "connect 127.0.0.1:40001") [ -f "$FAKE/paired" ] && touch "$FAKE/on"; exit 0 ;;
  "pair 127.0.0.1:40002 123456") touch "$FAKE/paired"; echo "Successfully paired to 127.0.0.1:40002" ;;
  *get-state) [ -f "$FAKE/on" ] && echo device || exit 1 ;;
  *"shell echo"*|*shell*) cat "$FAKE/dump" ;;
esac
A
chmod +x "$work/bin/adb"
dump(){ cat > "$work/dump" <<D
@maker $1
WifiInfo: SSID: "우리집, RSSI: -11, Link speed: 5Mbps", BSSID: aa:bb:cc:dd:ee:ff, MAC: 02:00:00:00:00:00, IP: /192.168.0.7, Security type: 2, Supplicant state: COMPLETED, Wi-Fi standard: 6, RSSI: -52, Link speed: 866Mbps, Tx Link speed: 866Mbps, Frequency: 5180MHz, Net ID: 3
      mSignalStrength=SignalStrength:{mCdma=Invalid,mLte=CellSignalStrengthLte: rssi=-63 rsrp=$2 rsrq=-9 rssnr=12 cqiTableIndex=2147483647 cqi=2147483647 ta=2147483647 level=4 parametersUseForLevel=0,mNr=CellSignalStrengthNr:{ csiRsrp = 2147483647 csiRsrq = 2147483647 csiCqiTableIndex = 2147483647 csiCqiReport = [] ssRsrp = $3 ssRsrq = 2147483647 ssSinr = 2147483647 level = 0 },primary=CellSignalStrengthLte}
  enabled: true
  ConnectionState: STATE_CONNECTED
Current Battery Service state:
  Max charging current: 0
  Charge counter: 2890000
  status: 3
  level: 78
  voltage: 4021
  temperature: 312
@now $4
@sys 
D
}
row(){ tail -n1 "$HOME"/wear-data/phone-*.csv | cut -d, -f2-; }
run(){ printf '%b' "$1" > "$work/in"; WEAR_TTY="$work/in" WEAR_INTERVAL="${IV:-0.2}" WEAR_ROUNDS="$2" timeout 50 bash "$W" phone > "$work/out" 2>&1; }
one(){ run "\n" 1; r=$(row); [ "$r" = "$1" ] && echo "맞음 $r" || { f "값: $r (바라던 값 $1)"; tail -3 "$work/out"; }; }

dump samsung -91 2147483647 -345
run "40001\n40002\n123456\n\n" 1; r=$(row)   # 처음: 페어링까지
[ "$r" = "-52,866,-91,4,1,1,-345,4021,31.2,78,0" ] && echo "맞음 $r" || { f "첫 줄: $r"; cat "$work/out"; }
dump samsung 2147483647 -101 -345000; one "-52,866,-101,5,1,1,-345,4021,31.2,78,0"   # 5G · µA 로 주는 삼성
dump Google -91 2147483647 15000; one "-52,866,-91,4,1,1,15,4021,31.2,78,0"            # 다른 회사는 늘 µA
printf '@maker samsung\n  enabled: false\nCurrent Battery Service state:\n  status: 2\n  level: 50\n  voltage: 3900\n  temperature: 250\n@now \n@sys \n' > "$work/dump"; one ",,,,0,0,,3900,25,50,1"   # 와이파이·통신 없음, 전류 못 읽음
grep -rqE "우리집|aa:bb|192\.168" "$HOME" "$work/out" && f "와이파이 이름이나 주소가 남음"

# 올리기: 가짜 서버
cat > "$work/srv.mjs" <<'S'
import http from "node:http"; import fs from "node:fs"; let polls = 0, n = 0; const T = "a".repeat(64), D = process.env.FAKE, rows = new Map();
http.createServer((q, s) => { let b = ""; q.on("data", d => b += d).on("end", () => { const j = JSON.parse(b), out = (c, o) => { s.writeHead(c, { "Content-Type": "application/json" }); s.end(JSON.stringify(o)); };
  if (j.action === "pair_start") return out(200, { ok: true, code: "012345", secret: "b".repeat(64), expires_in: 600 });
  if (j.action === "pair_poll") return out(200, ++polls < 3 ? { ok: true, status: "waiting" } : { ok: true, token: T, status: "linked" });
  if (q.headers.authorization !== "Bearer " + T || fs.existsSync(D + "/revoked")) return out(401, { ok: false });
  if (++n === 2) return q.socket.destroy();   // 한 번은 답 없이 끊김
  for (const r of j.rows) { if (r.length !== 12) return out(400, {}); rows.set(r[0], r); } fs.writeFileSync(D + "/got", JSON.stringify([...rows.values()])); out(200, { ok: true }); }); }).listen(18765, "127.0.0.1");
S
node "$work/srv.mjs" & srv=$!; trap 'kill $srv 2>/dev/null' EXIT
for i in $(seq 1 100); do (exec 3<>/dev/tcp/127.0.0.1/18765) 2>/dev/null && break; sleep 0.2; done   # 서버가 늦게 떠도 기다림 (CI 에서 1초로는 모자랐음)
export WEAR_CLOUD_URL=http://127.0.0.1:18765/ WEAR_PAIR_WAIT=0.1 WEAR_SEND_EVERY=2
dump samsung -91 2147483647 -345; IV=1.1 run "y\n" 7
grep -q 012345 "$work/out" || f "숫자를 보여 주지 않음"; grep -q "a\{64\}" "$work/out" && f "토큰이 화면에 나옴"
[ "$(stat -c %a "$HOME/.wear_phone_token")" = 600 ] || f "토큰 파일을 남이 읽을 수 있음"
have=$(cat "$HOME"/wear-data/phone-*.csv | grep -cE '^[0-9]'); got=$(node -p 'JSON.parse(require("fs").readFileSync(process.env.FAKE+"/got")).length'); want=$(cat "$HOME"/wear-data/phone-*.csv | grep -E '^[0-9]' | cut -d, -f1 | sort -u | wc -l)
echo "모은 줄 $have · 시각 $want · 서버 $got"; [ "$got" -ge $((want-2)) ] && [ "$got" -gt 3 ] || f "끊긴 뒤 이어 보내지 못함"
node -e 'const r=JSON.parse(require("fs").readFileSync(process.env.FAKE+"/got")); if(!r.flat().every(x=>x===null||typeof x==="number")) process.exit(1)' || f "숫자가 아닌 것이 감"
touch "$work/revoked"; sleep 1; IV=1.1 run "" 3; [ ! -e "$HOME/.wear_phone_token" ] || f "끊은 뒤에도 토큰이 남음"; grep -q "연결을 끊으셨어요" "$work/out" || f "끊긴 안내 없음"
[ "$fail" = 0 ] && echo "이상 없음" || { echo "실패 $fail"; exit 1; }
