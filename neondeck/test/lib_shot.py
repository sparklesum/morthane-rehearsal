from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={'width': 1280, 'height': 720})
    pg.goto('http://127.0.0.1:7790/couch'); pg.wait_for_timeout(2000)
    pg.keyboard.press('ArrowDown'); pg.keyboard.press('Enter'); pg.wait_for_timeout(1500)
    for k in ['ArrowDown','ArrowDown','ArrowDown','ArrowDown']: pg.keyboard.press(k); pg.wait_for_timeout(200)
    pg.wait_for_timeout(800); pg.screenshot(path='/tmp/lib.png')
    pg.click('#q'); pg.keyboard.type('dune'); pg.wait_for_timeout(400)
    print('search dune ->', pg.evaluate("[...document.querySelectorAll('#grid .tile .t')].map(e=>e.textContent).join(', ')"))
    pg.keyboard.press('Escape'); pg.wait_for_timeout(200)
    b.close()
