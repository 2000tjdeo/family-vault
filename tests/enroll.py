"""에뮬레이터에 임시 화면 잠금 PIN(1111)과 가상 지문 1개를 등록한다. 끝나면 `locksettings clear --old 1111`로 지운다."""
import os, re, subprocess, time, json
ADB = os.path.expanduser('~/Library/Android/sdk/platform-tools/adb')
def sh(*a): return subprocess.run([ADB, *a], capture_output=True, text=True).stdout
def count():
    m = re.search(r'"count":(\d+)', sh('shell', 'dumpsys', 'fingerprint')); return int(m.group(1)) if m else 0
def ui():
    sh('shell', 'uiautomator', 'dump', '/sdcard/ui.xml'); x = sh('shell', 'cat', '/sdcard/ui.xml')
    return [(t, d, tuple(map(int, b))) for t, d, b in [(m.group(1), m.group(2), re.findall(r'\d+', m.group(3))) for m in re.finditer(r'text="([^"]*)"[^>]*?content-desc="([^"]*)"[^>]*?bounds="([^"]*)"', x)] if len(b) == 4]
def tap(b): sh('shell', 'input', 'tap', str((b[0] + b[2]) // 2), str((b[1] + b[3]) // 2))
sh('shell', 'locksettings', 'set-pin', '1111')
sh('shell', 'am', 'start', '-a', 'android.settings.FINGERPRINT_ENROLL')
seen = []
for i in range(45):
    time.sleep(1.2)
    if count() >= 1 and i > 3:
        nodes = ui(); done = [n for n in nodes if n[0].lower() in ('done', '완료')]
        if done: tap(done[0][2])
        break
    nodes = ui(); texts = [n[0] for n in nodes if n[0]]
    seen.append(' | '.join(texts)[:120])
    joined = ' '.join(texts).lower()
    if 'pin' in joined and ('enter' in joined or 're-enter' in joined or 'confirm' in joined or '입력' in joined):
        sh('shell', 'input', 'text', '1111'); sh('shell', 'input', 'keyevent', '66'); continue
    btn = next((n for n in nodes if n[0].lower() in ('i agree', 'agree', 'more', 'next', 'start', 'continue', '동의', '다음', '더보기', '계속')), None)
    if btn: tap(btn[2]); continue
    sh('emu', 'finger', 'touch', '1'); time.sleep(0.4); sh('emu', 'finger', 'remove')
print(json.dumps({'fingerprints': count(), 'screens': seen[-6:]}, ensure_ascii=False))
