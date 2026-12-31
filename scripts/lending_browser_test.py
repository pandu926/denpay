"""Run against scripts/preview.sh. Wallet, market, auth and transaction endpoints are intercepted."""
from pathlib import Path
import json
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright, expect
import shutil

sample=json.loads((Path(__file__).resolve().parents[1]/"frontend/tests/lending-fixture.json").read_text())
wallet=sample["wallet"]
position=dict(id=None, supply="0", debt="0", ltv="0", max_ltv="0", liquidation="0",
              usdc_debt="0", supported=True, deposits=[])
rate=dict(supply="0.04",borrow="0.06",ltv="0.74",price="1")

def intercept(route):
    url=urlparse(route.request.url)
    if url.netloc!="127.0.0.1:8137":
        return route.abort()
    path=url.path
    if not path.startswith("/api/"):
        return route.continue_()
    replies={
        "/api/config/public":dict(vibed_mode="sandbox",vibed_terminal_base_url="/api/test"),
        "/api/auth/nonce":dict(message="Fixture message",nonce="mock"),
        "/api/auth/verify":{},
        "/api/lending/market":dict(USDC=rate,SOL=rate,checked="2026-12-30T00:00:00Z"),
        "/api/lending/account":dict(wallet=wallet,position=position,interest="0",watch=None),
        "/api/lending/prepare":dict(transaction=sample["USDC"],table=sample["table"],
          blockhash="1"*32,wallet=wallet,position=position,riskEstimate="0"),
        "/api/lending/status":dict(status="finalized"),
    }
    route.fulfill(json=replies.get(path,{}))

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which("google-chrome"),headless=True)
    page=browser.new_page(viewport={"width":375,"height":812})
    page.set_default_timeout(6000)
    page.route("**/*",intercept)
    page.add_init_script("""window.calls=0;
      window.solana={isPhantom:true,publicKey:'%s',connect:async()=>window.solana,
      signMessage:async()=>new Uint8Array(64),
      signAndSendTransaction:async()=>{window.calls++;return {signature:'1'.repeat(64)}}}"""%wallet)
    page.goto("http://127.0.0.1:8137/#lending")
    page.get_by_text("Sign in with Solana",exact=True).click()
    page.locator("dialog").get_by_text("Sign in",exact=True).click()
    order=page.locator(".lendOrder")
    expect(page.get_by_text("Estimated USDC interest",exact=True)).to_be_visible()
    order.get_by_label("Amount",exact=True).fill("10")
    order.get_by_text("Simulate supply",exact=True).click()
    expect(order).to_contain_text("Simulation passed")
    order.get_by_text("Cancel",exact=True).click()
    order.get_by_label("Amount",exact=True).fill("11")
    order.get_by_text("Simulate supply",exact=True).click()
    expect(order).to_contain_text("Signing blocked")
    assert page.evaluate("window.calls")==0
    order.get_by_label("Amount",exact=True).fill("10")
    order.get_by_text("Simulate supply",exact=True).click()
    order.get_by_text("Review in wallet",exact=True).click()
    expect(order).to_contain_text("finalized")
    assert page.evaluate("window.calls")==1
    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
    page.get_by_text("Borrow",exact=True).click()
    expect(order.get_by_text("Simulate borrow",exact=True)).to_be_disabled()
    browser.close()
    print("Wallet review, cancellation, amount mismatch, mock finality, borrow guard and mobile layout passed")
