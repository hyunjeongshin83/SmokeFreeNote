# 실험용 판 만들기 — 저장소 두 개의 커밋을 /tmp/lab/<id>/ 로 풀고, 일부는 한 가지만 바꾼다. 앱 본체에는 들어가지 않는 실험 도구.
import os, re, subprocess, shutil, sys, json
OUT = '/tmp/lab'
def export(repo, ref, d):
    os.makedirs(d, exist_ok=True)
    tar = subprocess.run(['git', '-C', repo, 'archive', ref], check=True, capture_output=True).stdout
    subprocess.run(['tar', '-x', '-C', d], input=tar, check=True)
def edit(d, f, fn):
    p = os.path.join(d, f); s = open(p, encoding='utf-8').read(); t = fn(s)
    assert t != s, (d, f, 'no change'); open(p, 'w', encoding='utf-8').write(t)
no_csp = lambda s: re.sub(r'<meta http-equiv="Content-Security-Policy"[^>]*>\n', '', s)
gh_font = lambda s: s.replace('cdn.jsdelivr.net/npm/pretendard@1.3.9/', 'cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/')
def async_fonts(s):
    s = s.replace('<link href="https://fonts.googleapis.com/css2?family=Gaegu:wght@700&display=swap" rel="stylesheet">',
                  '<link href="https://fonts.googleapis.com/css2?family=Gaegu:wght@700&display=swap" rel="stylesheet" media="print" onload="this.media=\'all\'">')
    return re.sub(r'<link rel="stylesheet" href="(https://cdn\.jsdelivr\.net/[^"]*pretendard\.css)">', r'<link rel="stylesheet" href="\1" media="print" onload="this.media=\'all\'">', s)
V = []
for app, repo, f, old, mid, main in [('sf', '.', 'SmokeFree_app.html', 'de38563', 'cd484e3', 'origin/main'),
                                     ('na', 'na', 'NonAlcohol_app.html', '8ccf1dd', '09747f3', 'origin/main')]:
    for i, ref in [('0-old', old), ('1-csp', mid), ('2-main', main)]:
        export(repo, ref, f'{OUT}/{app}{i}'); V.append({'id': f'{app}{i}', 'path': f'/{app}{i}/{f}'})
    for i, fn in [('3-noCSP', no_csp), ('4-ghFont', gh_font), ('5-asyncFont', async_fonts)]:
        d = f'{OUT}/{app}{i}'; export(repo, main, d); edit(d, f, fn); V.append({'id': f'{app}{i}', 'path': f'/{app}{i}/{f}'})
print(json.dumps(V))
