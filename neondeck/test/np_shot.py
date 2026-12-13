from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto('http://127.0.0.1:7790/couch'); pg.wait_for_timeout(3500)
    for k in ['ArrowDown'] * 4: pg.keyboard.press(k); pg.wait_for_timeout(150)
    pg.wait_for_timeout(800); pg.screenshot(path='/tmp/np.png'); b.close()
