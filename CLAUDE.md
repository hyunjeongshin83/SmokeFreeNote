# 이 저장소에서 일할 때

금연노트 — 숙명여대 약학대학 방준석 교수님 연구실. 고령친화 금연 도우미 PWA (정적 파일 · 빌드 없음).
백신노트 · 메디노트와 한 팀이 만든 것처럼 보여야 합니다.

## 1. 문서

```
docs/DESIGN.md       정한 것 (기록 모델 · 알림 · 데이터). 여기 없는 것은 아직 안 정한 것
docs/DATA-MODEL.md   기록·알림의 근거 (사실·출처만)
docs/COMPETITORS.md  경쟁 앱과 무작위 시험 (사실·출처만)
docs/DEVICES.md      기기로 흡연을 잴 수 있나 (사실·출처만)
docs/NATIVE.md       네이티브 앱 4단계 계획 (1·2단계는 android/ 에 있음)
docs/experiments/ecig-sensing/  전자담배 센서 자동 수집 시뮬레이션 (제안 · 가정 포함 · 앱에 반영 안 됨)
labs/wrist-gesture/  손목 동작 흡연 후보 규칙 (가짜 가속도로만 시험 · 앱에 연결 안 됨)
docs/WEAR-CLOUD.md   시계 기록을 본인 서버에 모으기 (server/wear · wear/ 화면 · 기본 꺼짐)
docs/WEAR-UPDATE.md  시계 앱이 PC 없이 자기 새 판 받기 (설치는 늘 시계에서 본인이 승인)
docs/PUFF-LINK.md    퍼프 연동 뼈대 (labs/puff-link/ · 가짜 기기만 · 앱 본체에 연결 안 됨)
```

화면은 둘입니다 (MediNote 와 같은 구조): **`SmokeFree_app.html`** 이 앱 본체(웹앱 · 모바일 · 안드로이드 앱이 모두 이것)이고, `index.html` 은 휴대폰에서는 앱으로 바로 넘기고
컴퓨터에서는 「웹앱 | 모바일 앱」을 나란히 보여 주는 안내 화면입니다. 화면을 고칠 곳은 `SmokeFree_app.html` 한 곳입니다.
안드로이드 셸은 `android/` 입니다. 앱 화면은 `SmokeFree_app.html` 그대로이고 `assets/` 는 git 에 없습니다 —
빌드 직전에 `python3 tools/build-packaged-app.py` 가 복사합니다. APK 는 Actions → 「안드로이드 APK」 → Artifacts.
이 작업 환경에서는 Gradle 을 못 돌립니다. 코틀린을 고쳤으면 PR 의 Actions 결과를 보고 빨간 것을 고치세요.
안드로이드 앱에 들어가는 금주노트(`assets/na/`)는 `android-build.yml` 의 NonAlcoholNote checkout `ref:` 커밋으로 고정돼 있습니다.
**금주노트를 병합할 때마다 그 `ref:` 를 새 병합 커밋으로 올리는 PR 을 냅니다** (대표님 2026-12-22). 그 PR 의 「안드로이드 APK」가 초록이면 병합합니다.

리서치 이슈는 `hyunjeongshin83/VaccineNote-Park` 의 `[리서치][금연앱]` 에 쌓입니다 (2026-09-25 기준).
그 이슈의 `fix` 칸을 고치면 `상태:` 를 `반영됨 · <이 저장소 커밋>` 으로 바꿉니다.

## 2. 결정 규칙 (대표님 · 2026-09-25)

설계 항목은 **근거가 가리키는 안을 택해 바로 반영**합니다 (`docs/DESIGN.md` 0절).
확인 없이 바꾸지 않는 것은 셋뿐입니다.

```
· 손님이 보는 문구·디자인의 큰 변경
· 건강 데이터가 기기 밖으로 나가는 것 (지금은 localStorage 뿐 · 예외는 3절)
· 돈이 드는 것 (푸시 서버 · 유료 서비스)
```

## 3. 데이터

모든 기록은 이 기기의 `localStorage` (`smokefree.v1`) 에만 있습니다. 위치를 수집하지 않습니다.
메인 코칭 카드로 보여 준 안내의 날짜별 이력(최근 30개)은 새 키 `smokefree.coach.v1` 에 따로 둡니다 — 기록 키는 건드리지 않고, 서버·연구 파일에는 들어가지 않으며 「모든 기록 지우기」에서 함께 지워집니다 (`coach.js`).
시계 물음(시계가 보낸 손 움직임 후보와 「피웠어요/아니에요」 답, 최근 200개)은 `smokefree.watch.v1` 에 따로 둡니다 — 같은 규칙(기록 키와 따로 · 서버·연구 파일 밖 · 「모든 기록 지우기」에서 함께 지움, `watchsense.js`). 「피웠어요」라고 답한 것만 기록이 됩니다. 요약 CSV 에는 가상 시계를 뺀 물음과 답이 「시계 물음」 줄로 들어가고, 파일은 사람이 공유 창에서 고른 곳으로만 갑니다.

저장 키 이름을 바꾸거나 옛 기록이 못 읽히게 하지 마세요 — 형식은 `docs/DESIGN.md` 2절.

**예외 — 연구용 Drive 저장 (`research.js` · `research-config.js`).** 코드는 있지만 `enabled:false` 가 기본값이라 설정이 채워지기 전에는
기록이 기기 밖으로 나가지 않고 화면에도 보이지 않습니다. 켜려면 IRB 동의 문구 · OAuth 클라이언트 ID · 교수님 확인이 먼저입니다 — `docs/RESEARCH-EXPORT.md`.
켜져도 참여자가 동의 화면에서 직접 켜야 하고, 기본은 **참여자 본인의 Google Drive** 한 곳에만 올라갑니다.
**예외 — 연구실 수신 (`labUrl` · 대표님 결정 2026-11-11 · `docs/RESEARCH-LAB.md`):** `research-config.js` 에 연구실 Apps Script 주소(`labUrl`)가 있으면 Drive 대신 **연구실 Google 시트**로 보냅니다(참여자 Google 로그인 없음). `labUrl` 이 비어 있는 지금은 이 길도 닫혀 있습니다.
**예외 — 시계 기록 클라우드 (`docs/WEAR-CLOUD.md` · 대표님 요청 2027-01-02):** 시계 앱에서 본인이 켜고 기록 화면(`wear/`)에서 허락했을 때만, 10초마다 줄인 움직임·맥박 숫자가 본인 Supabase 로 갑니다. 기본은 꺼짐이고 금연·금주 기록은 가지 않습니다.
「서버로 가지 않는다」고 쓰지 마세요 — `labUrl` 을 채우면 사실이 아닙니다.


## 4. 확인

```
node -e "…"   <script> 안을 뽑아 node --check
python3 -m http.server + Playwright 로 390px 에서 기록 저장·다시 시작 흐름을 실제로 눌러 봄
node tools/qa-check.cjs   금연노트·금주노트 가로 넘침·44px·기록 저장·진입화면을 한 번에 (이상 없으면 「이상 없음」 · 종료 코드 0)
```

색 대비를 바꿨으면 WCAG 상대휘도로 계산해 수치를 남기세요. 눈대중 금지.
재발(lapse)을 실패로 다루는 문구를 쓰지 마세요 — 대부분의 금연은 여러 번의 시도 끝에 성공합니다.

## 리뷰 봇

병합 전 봇 검토는 Codex 만 기준으로 합니다 (대표님 결정 2026-11-20). Sourcery 는 기다리지 않고 병합 판단에 쓰지 않습니다 — 달린 지적은 맞는지 보고 고칩니다. Codex 지적은 같은 PR 에서 고칩니다.
