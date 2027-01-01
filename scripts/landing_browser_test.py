"""Read-only browser checks for the landing page and public SPA routes."""
import os
import shutil
from playwright.sync_api import sync_playwright, expect

base = os.environ.get("DEMO_BASE", "http://127.0.0.1:8137").rstrip("/")
with sync_playwright() as pw:
    browser = pw.chromium.launch(executable_path=shutil.which("google-chrome"), headless=True)
    for width in (1440, 390):
        page = browser.new_page(viewport={"width": width, "height": 900})
        errors = []
        page.on("pageerror", lambda exc: errors.append(str(exc)))
        assert page.goto(base + "/").ok
        expect(page.locator(".landHero h1")).to_contain_text("portfolio pay")
        page.wait_for_function("document.fonts.check('16px Manrope')")
        page.get_by_role("button", name="Titanium finish").click()
        expect(page.get_by_role("button", name="Titanium finish")).to_have_attribute("aria-pressed", "true")
        page.get_by_role("button", name="Flip card").click()
        page.get_by_role("button", name="Reset rotation").click()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        print(width, "WebGL" if page.locator(".cardFallback").is_hidden() else "CSS fallback")
        if width < 840:
            page.locator(".landMenu").click()
        page.locator('nav a[href="#how"]').click()
        page.locator(".coffeeExample button").click()
        expect(page.locator(".coffeeExample")).to_contain_text("$16.60")
        page.locator("#profit-range").press("ArrowLeft")
        page.locator(".landSplit .landLink").click()
        expect(page.get_by_role("slider", name="Card share of eligible profit")).to_have_value("30")
        expect(page.locator(".demoGrid")).to_contain_text("$30.00")
        assert not errors, errors
        page.close()
    page = browser.new_page()
    for path, target in [
        ("/app", ".quick"),
        ("/smart-account", ".quick"),
        ("/benchmarks", ".proof"),
        ("/lending", ".quick"),
        ("/#lending", ".quick"),
    ]:
        response = page.goto(base + path)
        assert response and response.ok, path
        page.locator(target).first.wait_for(timeout=15000)
        print(path, response.status, page.url)
    browser.close()
