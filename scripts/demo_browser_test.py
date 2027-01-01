"""Walk the public, wallet-free demo. Only quote and read requests are permitted."""
from playwright.sync_api import sync_playwright, expect
import os, shutil
from urllib.parse import urlparse

base = os.environ.get("DEMO_BASE", "http://127.0.0.1:8137")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("google-chrome"), headless=True)
    for width in (1366, 375):
        p = browser.new_page(viewport={"width": width, "height": 900 if width>400 else 812})
        calls, errors = [], []
        p.on("pageerror", lambda e: errors.append(str(e)))
        def inspect(route):
            request = route.request
            path = urlparse(request.url).path
            if request.method != "GET" and not (request.method == "POST" and path == "/api/bridge/quote"):
                errors.append(path)
                return route.abort()
            calls.append(path)
            route.continue_()
        p.route("**/*", inspect)
        assert p.goto(base+"/demo").ok
        p.get_by_role("button", name="Spend $9.10").click()
        expect(p.get_by_role("heading")).to_have_text("Back to $10.")
        expect(p.locator(".quick main")).to_contain_text("19.68")
        assert p.evaluate("document.documentElement.scrollWidth <= innerWidth")
        p.get_by_role("button", name="Replay").click()
        p.get_by_text("Explore all nine steps",exact=False).click()
        buttons = p.locator(".stepNav button")
        panel = p.locator(".demoGrid")
        expect(buttons).to_have_count(9)
        for index, value in enumerate(["$1,220", "$56.52", "Supply SOL on Kamino", "11.11%",
                                      "$40.00", "$16.60", "$0.97", "5.93%", "Declined · card frozen"]):
            if index:
                p.locator(".demoFoot .primary").click()
            expect(panel).to_contain_text(value)
            if index == 2:
                expect(panel).to_contain_text("Kamino main market",timeout=12000)
            assert p.evaluate("document.documentElement.scrollWidth <= innerWidth"), index
            if index in (2,3,7,8) and os.getenv("DEMO_SHOTS"):
                p.screenshot(path=f"{os.environ['DEMO_SHOTS']}/demo-{width}-{index+1}.png")
        def slider(label,key):
            elem=p.get_by_role("slider",name=label)
            elem.press(key)
            expect(p.locator(".demoFoot .primary")).to_be_enabled()
        buttons.nth(3).click()
        p.get_by_role("checkbox").check()
        expect(panel).to_contain_text("$20.00")
        buttons.nth(4).click()
        expect(panel).to_contain_text("$55.00")
        buttons.nth(3).click()
        slider("Loan request","End")
        expect(panel).to_contain_text("Request blocked")
        slider("Loan request","ArrowLeft")
        slider("Loan request","ArrowLeft")
        buttons.nth(7).click()
        slider("SOL decline","End")
        expect(panel).to_contain_text("High LTV")
        slider("SOL decline","Home")
        expect(panel).to_contain_text("Approved")
        buttons.nth(1).click()
        slider("Principal target","End")
        buttons.nth(5).click()
        expect(panel).to_contain_text("Declined")
        buttons.nth(8).click()
        p.get_by_text("Start over",exact=True).click()
        expect(panel).to_contain_text("Compare transfer routes")
        buttons.nth(3).click()
        expect(p.get_by_role("checkbox")).not_to_be_checked()
        expect(panel).to_contain_text("11.11%")
        assert "/api/lending/market" in calls and "/api/bridge/quote" in calls and not errors, errors
        print(width, "9 steps, credit, LTV, reserve and reset passed")
        p.close()
    browser.close()
