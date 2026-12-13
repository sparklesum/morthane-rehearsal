from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto('http://127.0.0.1:7790/couch'); pg.wait_for_timeout(3500)
    for k in ['ArrowDown'] * 4: pg.keyboard.press(k); pg.wait_for_timeout(150)
    print('focused after 4x down:', pg.evaluate("document.activeElement.innerText.replace(/\\n/g,' | ')"))
    pg.wait_for_timeout(600); pg.screenshot(path='/tmp/dock.png')
    pg.keyboard.press('Enter'); pg.wait_for_timeout(300)
    pg.keyboard.press('ArrowRight'); pg.keyboard.press('Backspace'); pg.wait_for_timeout(400)
    b.close()
