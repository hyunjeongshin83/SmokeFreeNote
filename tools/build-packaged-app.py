#!/usr/bin/env python3
"""안드로이드 앱에 넣을 화면을 웹앱 원본에서 복사합니다.

앱 안의 assets/index.html 은 저장소 맨 위의 **SmokeFree_app.html**(웹앱 본체) 과 **같아야** 합니다.
저장소의 index.html 은 웹 · 앱 두 화면을 나란히 보여 주는 안내 화면이라 앱에는 넣지 않습니다 (MediNote 와 같은 구조).
손으로 옮기면 갈라집니다 — MediNote 가 두 달 넘게 그랬습니다 (MediNote #12).
그래서 assets/ 는 git 에 넣지 않고(android/.gitignore), 빌드 직전에 이 스크립트가 만듭니다.

    python3 tools/build-packaged-app.py          만들기
    python3 tools/build-packaged-app.py --check  갈라졌는지만 보기 (다르면 1)

금주노트도 같은 앱 안에서 엽니다 (대표님 2026-12-21 — 맥박 같은 기기 데이터는 안드로이드 앱에서만).
금주노트 저장소(hyunjeongshin83/NonAlcoholNote)를 저장소 맨 위 na/ 에 받아 두면(git 에는 넣지 않음)
assets/na/ 로 복사합니다. 없으면 금주노트 없이 만들고 알려만 줍니다. Actions 는 --require-na 로 반드시 넣습니다.
"""
import filecmp
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# (원본, 앱 안 이름) — 앱 본체는 index.html 이름으로도 넣는다 (MainActivity 가 assets/index.html 을 띄우고, sw.js 의 목록은 SmokeFree_app.html 도 찾는다)
FILES = [("SmokeFree_app.html", "index.html"), ("SmokeFree_app.html", "SmokeFree_app.html"), ("closed.js", "closed.js"), ("closed.html", "closed.html"),
         ("manifest.webmanifest", "manifest.webmanifest"), ("sw.js", "sw.js"),
         ("icon-192.png", "icon-192.png"), ("icon-512.png", "icon-512.png"), ("icon-512-maskable.png", "icon-512-maskable.png"),
         ("apple-touch-icon.png", "apple-touch-icon.png"), ("favicon-32.png", "favicon-32.png"),
         ("vendor/qrcodejs-1.0.0.min.js", "vendor/qrcodejs-1.0.0.min.js"),
         ("iqos-ble.js", "iqos-ble.js"),
         ("coach.js", "coach.js"),
         ("today.js", "today.js"),
         ("healthqr.js", "healthqr.js"),
         ("wristgesture.js", "wristgesture.js"),
         ("watchsense.js", "watchsense.js"),
         ("trend.js", "trend.js"),
         ("wearables.js", "wearables.js"),
         ("visitreport.js", "visitreport.js"),
         ("dualwear.js", "dualwear.js")]
DEST = ROOT / "android" / "app" / "src" / "main" / "assets"
# 금주노트 — (원본, assets/na/ 안 이름). 앱 본체·저장 코드·시계·탄산·맥박 코드와 아이콘
NA_DIR = ROOT / "na"
NA_FILES = ["NonAlcohol_app.html", "nadb.js", "research-config.js", "research.js", "wristgesture.js", "watchsense.js", "intake.js", "hrline.js", "wearables.js", "visitreport.js", "dualwear.js",
            "sw.js", "manifest.webmanifest", "icon-192.png", "icon-512.png", "icon-512-maskable.png", "apple-touch-icon.png",
            "favicon-32.png", "vendor/sql-wasm.js", "vendor/sql-wasm.wasm"]


def main() -> int:
    check = "--check" in sys.argv
    need_na = "--require-na" in sys.argv
    DEST.mkdir(parents=True, exist_ok=True)
    diff = []
    pairs = [(ROOT / sname, DEST / name, name) for sname, name in FILES]
    if (NA_DIR / "NonAlcohol_app.html").exists():
        pairs += [(NA_DIR / n, DEST / "na" / n, "na/" + n) for n in NA_FILES]
    elif need_na:
        print("금주노트가 없습니다: 저장소 맨 위 na/ 에 NonAlcoholNote 를 받아 주세요")
        return 2
    else:
        print("금주노트(na/)가 없어 금연노트만 넣습니다")
    for src, dst, name in pairs:
        dst.parent.mkdir(parents=True, exist_ok=True)
        if not src.exists():
            print(f"원본이 없습니다: {name}")
            return 2
        if check:
            if not dst.exists() or not filecmp.cmp(src, dst, shallow=False):
                diff.append(name)
        else:
            shutil.copy2(src, dst)
    if check:
        if diff:
            print("앱 화면이 웹앱과 다릅니다: " + ", ".join(diff))
            return 1
        print("앱 화면이 웹앱과 같습니다.")
        return 0
    print(f"{len(pairs)}개 파일을 {DEST.relative_to(ROOT)} 에 복사했습니다.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
