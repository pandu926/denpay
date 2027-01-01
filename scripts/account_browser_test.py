"""Public navigation, read-only quotes, and paper balances. No wallet access."""
from playwright.sync_api import sync_playwright,expect
import os,shutil
base=os.getenv("DEMO_BASE","http://127.0.0.1:18137")
with sync_playwright() as pw:
 b=pw.chromium.launch(executable_path=shutil.which("google-chrome"))
 for w in [1440,375]:
  p=b.new_page(viewport={"width":w,"height":920})
  errors=[]
  p.on("pageerror",lambda e: errors.append(str(e)))
  p.on("request",lambda r: errors.append(r.url) if r.method=="POST" and "/api/bridge/quote" not in r.url else None)
  assert p.goto(base+"/app").ok
  def nav(label):
   p.locator('.deskNav').get_by_text(label,exact=True).click()
   p.wait_for_timeout(280)
   assert p.evaluate("document.documentElement.scrollWidth <= innerWidth"),label
   print(w,label,flush=True)
  def shot(name):
   if os.getenv("DEMO_SHOTS"):p.screenshot(path=f"{os.environ['DEMO_SHOTS']}/DenPay-{name}-{w}.png")
  nav("Trade")
  btn=p.get_by_role('button',name="Simulate buy")
  expect(btn).to_be_enabled(timeout=30000)
  expect(p.locator('canvas').first).to_be_visible(timeout=12000)
  expect(p.get_by_placeholder('Search symbol or mint...')).to_be_visible(timeout=12000)
  expect(p.get_by_text('Loading markets...')).to_have_count(0,timeout=14000)
  shot("Trade")
  btn.click()
  expect(p.locator(".paperOrder")).to_contain_text("$900.00")
  p.get_by_role('button',name='Sell',exact=True).click()
  p.get_by_text("100%",exact=True).click()
  p.get_by_role('button',name="Simulate sell").click()
  expect(p.locator(".paperOrder")).to_contain_text("Sold")
  nav("Advanced")
  expect(p.locator(".demoGrid")).to_contain_text("$35.00")
  shot("Advanced")
  p.get_by_role("slider",name="Card share of eligible profit").press("ArrowLeft")
  expect(p.locator(".demoGrid")).to_contain_text("$30.00")
  nav("Lend")
  p.get_by_role("button",name="Repay",exact=True).click()
  p.get_by_role("button",name="Simulate repay").click()
  expect(p.locator(".lend")).to_contain_text("Repay simulated")
  nav("Transfer")
  expect(p.get_by_label("Transfer amount")).to_be_visible()
  p.get_by_text("Polygon",exact=True).click()
  nav("Cards")
  p.locator(".cardTools").get_by_text("Spend to DCA").click()
  expect(p.locator(".demoGrid")).to_contain_text("$0.97")
  p.locator('.demoToggle input').uncheck()
  expect(p.locator(".demoGrid")).to_contain_text("$0.37")
  p.locator('.toolMenu').get_by_text("Crash Shield").click()
  expect(p.locator(".demoGrid")).to_contain_text("Frozen")
  nav("System")
  expect(p.locator('.deskGrid:visible')).to_contain_text('devnet')
  nav("Overview")
  shot("Overview")
  assert not errors,errors
  p.close()
 b.close()
