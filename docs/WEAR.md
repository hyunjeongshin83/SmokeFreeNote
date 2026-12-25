# 픽셀 워치 시계 앱 (android/wear) — 2026-12-25

대표님 요청 「시계 앱 만들기」(2026-12-25). 맥박만으로는 음주·흡연을 알 수 없어서, 시계가 **손 움직임**을 보내고
휴대폰 화면이 「방금 피우셨나요?」·「술 드셨나요?」를 **묻기만** 합니다. 답한 것만 기록됩니다. 시계는 판정하지 않습니다.

## 흐름

```
시계 SenseService  가속도(중력 포함) 25번/초 · 10초 묶음
  └ Wearable MessageClient  /smokefree/accel  (int n, n×[long t, float ax, ay, az] · little-endian)
휴대폰 WatchListener  화면이 열려 있으면 바로, 닫혀 있으면 files/watch-accel.bin 에 (최근 약 1시간 반)
  └ MainActivity  화면이 다 열린 뒤 window.onWatchSamples([{t, ax, ay, az}])
화면 (금연노트 · 금주노트)  wristgesture.js 가 손 움직임 후보를 찾고, 「시계가 보내면 물어보기」가 켜져 있으면 메인에서 묻기
```

- 위치·심박·소리는 모으지 않습니다. 가속도는 시계 → 휴대폰으로만 가고 서버로 가지 않습니다.
- 휴대폰과 시계 앱은 applicationId(`kr.medit.smokefreenote`)와 서명 키가 같아야 메시지가 오갑니다. Actions 가 같은 고정 키로 둘 다 서명합니다.
- 열려 있는 화면(금연노트 또는 금주노트) 한 곳이 받습니다.

## 설치 (시험용 · 스토어 아님)

픽셀 워치에는 스토어 밖 앱을 휴대폰만으로 깔 수 없어 컴퓨터가 한 번 필요합니다 (Android 기본 방법).

1. 시계: 설정 → 시스템 → 정보 → 버전 → 빌드 번호를 7번 눌러 개발자 옵션 켜기
2. 시계: 개발자 옵션 → ADB 디버깅 · 무선 디버깅 켜기 → 「새 기기 페어링」에서 IP·포트·코드 보기 (시계와 컴퓨터가 같은 와이파이)
3. 컴퓨터(Android platform-tools): `adb pair IP:포트` → 코드 입력 → `adb connect IP:포트`
4. `adb install smokefreenote-wear-debug.apk` (Releases 「apk-latest」 또는 Actions → 「안드로이드 APK」 → Artifacts 의 시계 APK)
5. 휴대폰에도 같은 빌드의 금연노트 앱이 깔려 있어야 합니다
6. 시계에서 「금연·금주노트 시계」를 열고 켜기 → 활동 인식 허용
7. 휴대폰 화면의 「금주노트」 아이콘으로 열어(앱을 닫아 둔 동안 받은 손 움직임도 금주노트가 먼저 받습니다) 도움 탭 「시계로 묻기」에서 「시계가 보내면 물어보기」 켜기

## 휴대폰만으로 깔기 (Termux · 한 줄)

컴퓨터 없이 휴대폰 Termux 에서 깔 수 있습니다. 시계 무선 디버깅을 켠 뒤 Termux 에 붙여 넣으세요.

```
curl -fsSLo w.sh https://raw.githubusercontent.com/hyunjeongshin83/SmokeFreeNote/main/tools/termux-wear-install.sh && bash w.sh
```

`tools/termux-wear-install.sh` 가 adb 도구 설치 → 시계 APK 받기 → 연결(이미 페어링했으면 건너뜀) → 페어링 → 설치 → 시계 앱 열기를 차례로 하고, 시계 화면의 숫자만 묻습니다.
실패하면 까닭(코드 틀림 · 포트 바뀜 · 같은 와이파이 아님/기기끼리 연결 막힘 · 서명 다른 옛 앱)과 다음에 할 일 하나를 말합니다.
블루투스만으로는 안 됩니다: Wear OS 3 부터 블루투스 디버깅을 지원하지 않습니다(developer.android.com · Debug a Wear OS app). 와이파이가 기기끼리 연결을 막으면 휴대폰 핫스팟에 시계를 붙이세요.
시험: 가짜 adb 로 이미 페어링 · 처음 페어링 · 코드 틀림 · 코드 자릿수 · 주소 모양 · 연결 거부 · 서명 다름 · `curl | bash` 입력을 돌려 봤습니다.
2026-12-25 사용자가 갤럭시 Z 플립4 + 픽셀 워치 5 에서 실제로 돌려 페어링 · 설치 · 앱 열기까지 됐습니다 (연결은 첫 화면 주소로).

## 한 단어 명령 `wear` (다시 잇기 · 시계 앱 깔기 · 1분 시험)

한 번만 설치하면 그 뒤로는 `wear` 한 단어로 다시 잇습니다. 와이파이가 바뀌면 시계 무선 디버깅 포트가 바뀌는데, 지난 시계 IP 를 기억해 두고 포트만 넣어도 되게 했습니다.

```
if [ -e "$PREFIX/bin/wear" ] && ! grep -q "금연·금주노트" "$PREFIX/bin/wear"; then echo "이미 다른 wear 명령이 있어요"; else curl -fsSLo "$PREFIX/bin/wear" https://raw.githubusercontent.com/hyunjeongshin83/SmokeFreeNote/main/tools/wear.sh && chmod +x "$PREFIX/bin/wear" && wear; fi
```

- `wear`: 이미 이어졌으면 바로 끝 → 지난 시계 IP 의 끊긴 연결만 정리(다른 기기는 그대로) → 자동 찾기(하나만 보일 때) → 못 찾으면 첫 화면 주소를 묻기(포트만 넣어도 됨 · 빈칸·틀린 모양·거절이면 다시 묻기) → 페어링이 필요할 때만 페어링 화면 주소와 6자리 코드.
- `wear install`: 잇고 시계 앱 최신 시험판을 깔고 열기.
- `wear test`: 잇고, 시계 앱이 모으는 중인지 본 뒤 1분 동작을 안내(가만히 15초 → 컵을 입에 4번, 10초 간격 → 걷기 10초) → 시계 앱 전용 파일 `files/test_last.csv`(시험판만, 마지막 2분 가속도)를 `adb run-as` 로 읽어 10초마다 표본 수·흔들림·팔 든 각도를 보이고, 금주노트 `wristgesture.js`(마시기 값)로 잡힌 동작 횟수와 물었을 횟수를 보입니다. 판정은 하지 않습니다. 자료는 휴대폰 `$HOME/wear_test.csv` 에만 남습니다.
- 맥박: 시험판에서 「켜기」를 누를 때 「신체 센서」를 허용하면, 시계 앱이 심박도 마지막 2분을 시계 안 `files/test_hr.csv` 에 남기고 `wear test` 가 10초마다 평균·가장 낮음~높음을 숫자로만 보입니다. 심박은 휴대폰으로 보내지 않고, 허용하지 않아도 가속도 시험은 그대로 됩니다. 판정은 하지 않습니다.
- `watch` 는 Termux 의 다른 명령(procps)과 이름이 겹쳐 `wear` 로 했습니다. 이미 다른 `wear` 가 있으면 덮어쓰지 않습니다.
- 휴대폰 핫스팟에 시계를 붙인 경우는 아직 시험하지 못했습니다. 공용 와이파이에서는 다 쓴 뒤 시계 무선 디버깅을 꺼 주세요.

## 한계

- 실제 픽셀 워치로는 아직 확인하지 않았습니다 (이 작업 환경에서는 Gradle·기기가 없음).
- 손 움직임 감지 값은 공개 손목 흡연 자료(SED, 궐련)로만 맞췄습니다. 마시기 동작은 시험값입니다.
- 시계 배터리를 씁니다. 하드웨어가 10초씩 모아 깨우게 해 두었지만 실제 소모는 재 보지 않았습니다.
