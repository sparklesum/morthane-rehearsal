from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto('http://127.0.0.1:7790/couch'); pg.wait_for_timeout(1200)
    pg.screenshot(path='/tmp/hub1.png')
    print('start:', pg.evaluate("document.activeElement.id"))
    for k in ['ArrowDown']:
        pg.keyboard.press(k); pg.wait_for_timeout(150); print(k, pg.evaluate("document.activeElement.id"))
    print('focused:', pg.evaluate("document.activeElement.innerText.replace(/\\n/g,' | ')"))
    pg.keyboard.press('Enter'); pg.wait_for_timeout(900)
    pg.screenshot(path='/tmp/hub2.png')
    pg.keyboard.press('ArrowRight'); pg.keyboard.press('Enter'); pg.wait_for_timeout(500)   # Series tab
    pg.keyboard.press('ArrowDown'); pg.keyboard.press('Enter'); pg.wait_for_timeout(500)   # open first series
    print('episodes:', pg.evaluate("[...document.querySelectorAll('#grid .tile .t')].map(e=>e.textContent).join(', ')"))
    pg.keyboard.press('Enter'); pg.wait_for_timeout(500)
    print('toast:', pg.evaluate("document.getElementById('toast').textContent"))
    b.close()
