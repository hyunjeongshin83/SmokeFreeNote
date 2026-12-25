# 안드로이드 헬스(Health Connect)에 음주 기록 남기기 — 조사 (2026-12-25)

대표님 요청: 「음주 apk도 헬스 기기에 추가」 · 「안드로이드 헬스에 메뉴 기능 추가하는 것 리서치」.

## 알아낸 것 (사실 · 출처)

- Health Connect 에 음주 기록 칸이 새로 생겼습니다: `android.health.connect.datatypes.AlcoholConsumptionRecord`.
  「Added in API level 37 · Also in U Extensions 21」. 음료 종류에 소주(`SOJU`)·맥주(`BEER`)·와인 등이 있고,
  한 잔 용량(`servingVolume`)·도수(`alcoholByVolume`)·메모를 넣습니다. 권한은 `android.permission.health.READ_ALCOHOL_CONSUMPTION` · `WRITE_ALCOHOL_CONSUMPTION`.
  출처: developer.android.com/reference/android/health/connect/datatypes/AlcoholConsumptionRecord (2026-12-25 읽음), HealthPermissions.
- Jetpack `connect-client` 공개 안내(데이터 형식 표 · 출시 노트)에는 아직 음주 기록이 없습니다. 그래서 플랫폼 API 로 씁니다.
- 휴대폰이 API 37 이거나, Android 14 이상에서 시스템 업데이트로 U Extensions 21 을 받아야 그 칸이 있습니다. 어느 휴대폰이 언제 받는지는 확인하지 못했습니다.
- 탄산음료·단 것: Health Connect 에는 수분(`HydrationRecord` · 용량 필수)과 영양(`NutritionRecord` · 당 g)이 있지만, 금주노트는 「1잔 · 1번」만 세고 용량·g 을 모릅니다. 그래서 이번에는 넣지 않았습니다.
- 「헬스에 메뉴 추가」: 다른 앱이 Health Connect 화면 안에 자기 메뉴를 넣는 방법은 없습니다. 권한을 선언한 앱은 Health Connect 의 「앱 권한」 목록에 나오고,
  쓴 기록은 Health Connect 의 해당 칸(여기서는 음주)에 앱 이름과 함께 보입니다. 금연노트 앱은 이미 그 목록에 있습니다(걸음·심박·수면 읽기).

## 반영한 것

- 금주노트(앱 안에서만): 「「마셨어요」를 헬스 커넥트에도 남기기」 켜기. 기본은 꺼짐. 켜면 Health Connect 권한 화면이 한 번 뜹니다.
  켠 뒤 「마셨어요」로 저장한 기록만 잔 수만큼 남깁니다(가져오기·가상 시계·「넘겼어요」는 보내지 않음). 그 칸이 없는 휴대폰에서는 「아직 「음주」 칸이 없어요」라고만 보입니다.
- 셸: `AlcoholHealth.kt` (compileSdk 35 라 클래스를 이름으로 찾아 씀) · 권한 `WRITE_ALCOHOL_CONSUMPTION` 하나 · 휴대폰 화면에 「금주노트」 아이콘(같은 앱, 금주노트 화면부터 엶).
- Health Connect 는 휴대폰 안에 있지만, 거기서 허락한 다른 앱(삼성 헬스·핏빗 등)이 이 기록을 읽어 갈 수 있습니다. 화면에 그렇게 적었습니다.
- 금주노트에서 지운 기록은 Health Connect 에서 지워지지 않습니다(따로 지워야 함). 화면에 적었습니다.

## 아직 못 한 것

- 실제 휴대폰에서 시험하지 않았습니다(이 환경에는 기기가 없습니다).
