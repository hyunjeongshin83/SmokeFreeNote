# 금연노트 — 네이티브 앱 계획 (대표님 2026-09-25 결정 · VaccineNote-Park#58 VN-58-3)

`DEVICES.md` 가 보여 준 대로 시계 동작 감지 · Health Connect · CO 측정기 연동은 웹앱으로는 안 됩니다.
그래서 **네이티브로 갑니다.** 단계는 넷이고, 1단계와 2단계는 이 저장소에 이미 들어 있습니다.

## 1단계 — 안드로이드 셸 (들어 있음)

```
android/                       Gradle 프로젝트 · MediNote_apps_0706/android 와 같은 판본
  app/src/main/java/kr/medit/smokefreenote/
    MainActivity.kt            WebView 셸. window.Native 다리
    HealthConnectManager.kt    걸음 · 심박 · 수면 읽기 + 시계 센서(산소포화도 · 심박변이 · 안정시 심박 · 호흡수, 허락한 것만)
tools/build-packaged-app.py    index.html 등을 assets/ 로 복사 (git 에는 안 넣음)
.github/workflows/android-build.yml   push · PR 마다 APK (Actions → Artifacts)
```

- 화면은 웹앱 그대로입니다. `file://` 이 아니라 `WebViewAssetLoader` 로 띄워 서비스워커·알림이 웹과 같게 돕니다.
- 빌드는 Actions 에서만 확인됩니다 (이 작업 환경에는 Android SDK 가 없습니다). 첫 실행이 빨갛게 뜨면 로그에서 무엇이 안 받아졌는지 봅니다.

## 2단계 — Health Connect 읽기 (들어 있음 · 화면에 연결됨)

- 읽는 것: 지난 24시간 걸음 · 지난 6시간 심박 · 지난 24시간 수면(분). 여기에 시계가 Health Connect 에 올린 산소포화도(24시간 평균) · 심박변이 RMSSD(24시간 평균) · 안정시 심박(48시간 중 최근 1건) · 호흡수(24시간 평균)를 **허락한 것만** 덧붙입니다 — 핵심 셋만 허락해도 읽히고, 센서 하나가 실패해도 핵심 값은 돌려줍니다. 어느 기기가 쓴 값인지는 가리지 않습니다(Health Connect 의 모든 출처). **흡연 항목은 Health Connect 에 없습니다.**
- 쓰임: 도움 탭 「기기 연결」에 「건강 데이터 읽기」 단추. 값은 기록 탭 측정값(`measures[]`, kind `health`)으로 남고 통계에 보입니다.
- 동의: OS 권한 화면 + 「왜 읽는지」 화면(`ACTION_SHOW_PERMISSIONS_RATIONALE` · `VIEW_PERMISSION_USAGE`). 서버로 보내지 않습니다.
- 확인 못 한 것: 실기기. 권한 화면과 `connect-client 1.1.0-alpha07` 의 API 는 MediNote 와 같은 골격이라 Actions 빌드로 먼저 봅니다.

## 3단계 — Wear OS 시계 앱 (다음)

근거: StopWatch(https://doi.org/10.2196/56999) · Sense2Quit(https://doi.org/10.1007/s10461-025-04659-1). 둘 다 시계의 가속도·자이로로 「손을 입으로 가져가는 동작」을 잡습니다.

```
wear/  (새 Gradle 모듈)
  - 손목 IMU 50Hz 창(6초) → 간단한 규칙(손 올림 → 정지 2~4초 → 내림, 분당 2~6회 반복) 으로 후보
  - 후보가 나오면 시계에서 「지금 피우고 계신가요?」 한 번 묻고, 예/아니오만 폰으로 보냄 (Data Layer API)
  - 폰 앱은 그것을 episode 로 저장 — 사람이 확인한 것만 남깁니다 (오탐 대비)
  - 배터리: 감지는 기상 시간대만(조용한 시간엔 끔). StopWatch 가 배터리로 이탈이 났습니다
```

**시계 없이 먼저 시험 (2026-12-14)**: 위 규칙을 `labs/wrist-gesture/` 에 만들고 가짜 손목 가속도로 돌렸습니다. 시험하며 기준을 넓혔습니다(머무름 1~4.5초, 동작 간격 8~60초에 3번). 시계 앱으로 옮길 때는 위 글이 아니라 `wristgesture.js`(저장소 맨 위로 옮김 · `labs/wrist-gesture/gesture.js` 는 그것을 다시 내보냄) 의 값을 따르세요. 가짜 자료에서는 흡연을 모두 잡았고, 먹기·마시기에서 잘못 묻는 일이 남았습니다(시간당 약 10번·6번). 실제 성능이 아닙니다 — 자세한 것은 그 폴더 README.

**앱 쪽은 먼저 만들어 둠 (2026-12-17)**: 금연노트 화면이 시계 후보를 받아 묻는 길을 열어 두었습니다(`watchsense.js`). 시계 앱(또는 셸)이 할 일은 둘 중 하나입니다.
- `window.onWatchCandidate({t, n})` — 시계에서 감지기를 돌려 후보만 넘김 (t 는 동작 시각 epoch ms, n 은 동작 수)
- `window.onWatchSamples([{t, ax, ay, az}, …])` — 가속도를 묶음으로 넘기면 화면 안의 같은 감지기가 후보를 찾음

사용자가 도움 탭 「시계가 보내면 물어보기」를 켠 때만 받습니다. 받은 후보는 메인에서 「방금 피우셨나요?」로 한 번 묻고, 「피웠어요」만 그 시각으로 기록됩니다. 시계 없이도 「가상 시계로 시험해 보기」로 같은 흐름을 볼 수 있습니다(가상 물음은 통계·CSV 에 안 들어감).
안드로이드 셸에는 아이코스 일루마 퍼프 수 읽기(`Native.iqos*` · `IqosBle.kt` · 2026-12-21 · `docs/PUFF-LINK.md` 「셸에서 읽기」)도 있습니다. 시계에서 셸이 지금 받는 것은 Health Connect 값(심박·수면·심박변이 등)뿐이고, 손 움직임(가속도)은 위 시계 앱이 있어야 옵니다.
안드로이드 셸에는 `Native.shareFiles(json)` 이 생겨, 앱에서도 「약사·의사·보건소에 보내기」로 요약 CSV·기록 파일을 공유 창에 넘깁니다.

기계학습 모델은 2차. 1차는 규칙 + 사람 확인이면 충분하고, 이 데이터가 나중 모델의 학습 자료가 됩니다.

## 4단계 — iOS

Mac + Xcode 가 필요합니다. WKWebView 셸 + HealthKit(걸음 · 심박 · 수면) 은 MediNote 의 `ios/` 골격을 그대로 씁니다. 애플 워치 동작 감지는 watchOS 앱이 별도입니다.

## 정해야 할 것

- 3단계 착수 시점 — 안드로이드 APK 가 실기기에서 돌아간 뒤.
- 스토어 등록 여부 — 서명 키 · 개발자 계정(돈). 등록하면 「의료기기 해당여부」 문구 검토가 MediNote #15 와 같이 걸립니다.

- 금주노트도 같은 앱 안에서 엽니다 (2026-12-21 · 대표님 「하드웨어 데이터 센싱은 apk만」). 도움 탭 「금주노트 열기」 → `assets/na/NonAlcohol_app.html`. 빌드 때 Actions 가 NonAlcoholNote main 을 `na/` 에 받아 `tools/build-packaged-app.py --require-na` 로 넣습니다. 금주노트는 이 셸에서만 헬스커넥트 맥박을 읽어 탄산음료·단 것 기록 곁에 숫자로 적습니다(웹앱에는 맥박 칸이 없음). 두 앱의 기록 키(smokefree.v1 · nonalcohol.v1)는 따로입니다.
- 픽셀 워치 시계 앱 `android/wear` (2026-12-25): 손목 가속도를 휴대폰으로 보내 `window.onWatchSamples` 로 넘깁니다. 설치·흐름은 `docs/WEAR.md`.
- 헬스 커넥트 음주 칸 쓰기 · 「금주노트」 아이콘 (2026-12-25): `AlcoholHealth.kt`. 조사·범위는 `docs/HEALTH-ALCOHOL.md`.
