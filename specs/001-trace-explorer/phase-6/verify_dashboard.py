"""Exercise the generated offline file without a web service or external requests."""
import os
from pathlib import Path
import sys

from playwright.sync_api import expect, sync_playwright

from rollout import review


def verify(path):
    html = path.read_text(encoding="utf-8")
    expected = review()
    with sync_playwright() as engine:
        browser = engine.chromium.launch(executable_path=os.environ.get("CHROMIUM_PATH"))
        page = browser.new_page(service_workers="block")
        failures = []
        page.on("pageerror", lambda err: failures.append("page error"))
        page.on("console", lambda msg: failures.append("console error") if msg.type == "error" else None)
        url = "http://127.0.0.1:4719/rollout.html"

        def local_only(route):
            if route.request.url != url:
                failures.append("unexpected network request")
                route.abort()
            else:
                route.fulfill(body=html, content_type="text/html; charset=utf-8")

        page.route("**/*", local_only)
        page.goto(url)
        menu = page.get_by_role("combobox", name="Support cycle")
        active = page.locator(".cycle:visible")
        for width in (1280, 375, 320):
            page.set_viewport_size({"width": width, "height": 850})
            menu.focus()
            menu.press("Home")
            for i, cycle in enumerate(expected["cycles"]):
                if i:
                    menu.press("ArrowDown")
                expect(active).to_have_count(1)
                expect(active.locator("[data-decision]")).to_have_attribute("data-decision", cycle["decision"])
                expect(active).to_contain_text(cycle["cohort"])
                expect(active.get_by_role("table", name="Read health").locator("tbody tr")).to_have_count(7)
                if page.evaluate("document.documentElement.scrollWidth > innerWidth"):
                    raise ValueError(f"Page overflows at {width}px")
        page.locator("summary").click()
        expect(page.locator("details")).to_contain_text("coached")
        expect(page.locator("details")).to_contain_text("wrong target")
        expect(page.get_by_role("table", name="Pilot scores")).to_contain_text("11 / 12")
        browser.close()
        if failures:
            raise ValueError(failures[0])
    print("Verified all synthetic cycles, keyboard navigation, scorecard and offline layout.")


if __name__ == "__main__":
    verify(Path(sys.argv[1]))
