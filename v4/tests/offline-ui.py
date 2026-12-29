"""Build with node build.mjs, then run python tests/offline-ui.py.

Requires Playwright for Python and Chromium. No running server or credentials.
Use STUDIO_HTML to check another build, CHROMIUM_EXECUTABLE_PATH for a local browser.
"""
import os
import shutil
import unittest
from pathlib import Path

from playwright.sync_api import expect, sync_playwright


ROOT = Path(__file__).resolve().parents[1]
HTML = Path(os.getenv("STUDIO_HTML", ROOT / "Dataverse-Studio-v4.html"))
STOCK = "c87dd1f8-2da3-4a71-a276-da5d1151a640"


class OfflineStudio(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.html = HTML.read_text(encoding="utf-8")
        playwright = sync_playwright().start()
        cls.addClassCleanup(playwright.stop)
        exe = os.getenv("CHROMIUM_EXECUTABLE_PATH") or shutil.which("chromium")
        cls.browser = playwright.chromium.launch(executable_path=exe)
        cls.addClassCleanup(cls.browser.close)

    def setUp(self):
        self.errors, self.requests = [], []
        ctx = self.browser.new_context(
            viewport={"width": 1366, "height": 768}, service_workers="block",
            offline=True, reduced_motion="reduce",
        )
        self.addCleanup(ctx.close)
        ctx.route("**/*", lambda route: route.abort())
        ctx.on("request", lambda req: self.requests.append(req.url))
        self.page = p = ctx.new_page()
        p.set_default_timeout(4500)
        p.on("websocket", lambda socket: self.requests.append(socket.url))
        p.on("pageerror", lambda err: self.errors.append(str(err)))
        p.set_content(self.html)
        self.assertEqual(self.errors, [])
        self.find(".trace-card").first.wait_for()

    def tearDown(self):
        self.assertEqual(self.errors, [], "Uncaught browser errors")
        self.assertEqual(self.requests, [], "Offline mode attempted network access")

    def find(self, selector):
        return self.page.locator(selector)

    def action(self, name):
        return self.find(f'[data-action="{name}"]')

    def layout(self, name):
        return self.find(f'[data-layout="{name}"]')

    def environment(self, key):
        self.find("#environment-select").select_option(key)
        self.find(".trace-card").first.wait_for()
        expect(self.find("#environment-select")).to_have_value(key)

    def stock(self):
        self.environment("contoso-uat")
        self.find("#trace-search").fill("ValidateAllocation")
        expect(self.find(".correlation-id code")).to_have_text(STOCK)

    def test_matching_row_preserves_full_group_and_exception_navigation(self):
        self.stock()
        expect(self.find(".trace-card")).to_have_count(1)
        expect(self.find(".results-meta")).to_contain_text("1 matching row")
        expect(self.find(".execution-row")).to_have_count(4)
        expect(self.find(".operation-row")).to_have_count(3)
        expect(self.find(".edge-tag.hit")).to_have_count(1)
        expect(self.find(".trace-summary")).to_contain_text("225 ms")
        self.layout("metrics").click()
        expect(self.find(".metric-main strong").nth(1)).to_have_text("1")
        expect(self.find(".metric-main strong").last).to_have_text("—")
        self.action("focus-error").click()
        expect(self.find("#inspector-content")).to_contain_text("Insufficient stock")
        self.action("focus-error").click()
        expect(self.find(".inspector-heading")).to_contain_text("RecalculateAvailability")
        self.action("next-match").click()
        expect(self.find(".inspector-heading")).to_contain_text("ValidateAllocation")
        self.find('[data-tab="evidence"]').click()
        expect(self.find("#inspector-content")).to_contain_text("RecalculateAvailability")
        self.environment("contoso-prod")
        expect(self.find("#trace-search")).to_have_value("")
        expect(self.find(".correlation-id code")).not_to_have_text(STOCK)
        expect(self.find("main")).not_to_contain_text("Insufficient stock")

    def test_timing_evidence_path_and_report_scope(self):
        self.stock()
        self.action('timing').click()
        for value in ('225 ms', '390 ms', '200 ms', '220 ms', '5 ms'):
            expect(self.find('.modal-body')).to_contain_text(value)
        self.page.keyboard.press('Escape')
        self.find('[data-tab="evidence"]').click()
        expect(self.find('.call-path button')).to_have_count(2)
        self.find('.call-path button').first.click()
        expect(self.find('.inspector-heading')).to_contain_text('ReserveStock')
        self.find('[data-action="nav"][data-route="analytics"]').first.click()
        self.find('#report-sort').select_option('count')
        link = self.find('button.plugin-link').filter(has_text='NormalizeSku')
        expect(link.locator('xpath=ancestor::tr')).to_contain_text('82 ms')
        link.click()
        expect(self.find('.results-meta')).to_contain_text('24 matching rows')
        expect(self.find('.execution-row')).to_have_count(25)
        expect(self.find('.edge-tag.hit')).to_have_count(24)
        self.action('clear-pivot').click()
        self.find('#trace-search').fill('CheckCredit')
        expect(self.find('.trace-summary')).to_contain_text('Window unknown')
        expect(self.find('.execution-row')).to_contain_text('32 ms')
        self.find('#trace-search').fill('Order pricing')
        self.find('.edge-tag.unresolved').last.click()
        expect(self.find('.candidate-links button')).to_have_count(2)
        expect(self.find('.call-path')).to_have_count(0)

    def test_import_content_safety_and_export(self):
        import json
        row = {
            'plugintracelogid': '52a21111-0101-44de-82cb-8d3cab645e25',
            'correlationid': STOCK, 'requestid': '150b86b5-231a-4ea1-831a-6f5ed01abba0',
            'typename': 'Example.ImportedHandler', 'messagename': 'Update',
            'primaryentity': 'sample', 'depth': 2, 'mode': 0,
            'performanceexecutionstarttime': '2026-12-26T18:30:21.125Z',
            'performanceexecutionduration': 0, 'configuration': 'excluded setting',
            'messageblock': '<b>Literal trace</b>\nSecond line', 'exceptiondetails': None,
        }
        def put_json(value):
            self.action('import').first.click()
            self.find('#file-input').set_input_files({
                'name': 'traces.json', 'mimeType': 'application/json',
                'buffer': json.dumps(value).encode(),
            })
        put_json({'value': [row, row], '@odata.nextLink': 'https://example.invalid'})
        expect(self.find('.execution-row')).to_have_count(1)
        expect(self.find('.source-gap-note')).to_contain_text('Partial import')
        expect(self.find('.log-console')).to_contain_text('<b>Literal trace</b>')
        expect(self.find('.log-console b')).to_have_count(0)
        self.find('#log-search').fill("Second")
        expect(self.find('.log-line')).to_have_count(1)
        self.action('export').first.click()
        with self.page.expect_download() as download:
            self.action('download-json').click()
        data = json.loads(download.value.path().read_text())
        self.assertFalse(data['complete'])
        self.assertEqual(len(data['records']), 1)
        self.assertEqual(data['records'][0]['messageblock'], row['messageblock'])
        self.assertNotIn('excluded setting', str(data))
        put_json(data)
        expect(self.find('.execution-row')).to_have_count(1)
        expect(self.find('.log-console')).to_contain_text('Second line')
        self.action('export').first.click()
        with self.page.expect_download() as download:
            self.action('download-csv').click()
        text = download.value.path().read_text()
        self.assertIn('Example.ImportedHandler', text)
        self.assertNotIn('Second line', text)


    def test_splitter_keys_pointer_reset_and_transfer_to_inspector(self):
        expect(self.find('[role="separator"]')).to_have_count(3)
        for name in ("list", "label", "graph"):
            handle = self.find(".adjust-" + name)
            original = int(handle.get_attribute("aria-valuenow"))
            height = self.find(".inspector-content").bounding_box()["height"]
            handle.focus()
            self.page.keyboard.press("ArrowDown" if name == "graph" else "ArrowRight")
            expect(handle).to_have_attribute("aria-valuenow", str(original + 10))
            expect(handle).to_be_focused()
            if name == "graph":
                self.assertEqual(self.find(".inspector-content").bounding_box()["height"], height - 10)
            self.page.keyboard.press("Home")
            expect(handle).to_have_attribute("aria-valuenow", handle.get_attribute("aria-valuemin"))
            self.page.keyboard.press("End")
            expect(handle).to_have_attribute("aria-valuenow", handle.get_attribute("aria-valuemax"))
            self.page.keyboard.press("Enter")
            expect(handle).to_have_attribute("aria-valuenow", str(original))
            handle.scroll_into_view_if_needed()
            box = handle.bounding_box()
            x = box["x"] + box["width"]/2
            y = box["y"] + min(40, box["height"]/2)
            mouse = self.page.mouse
            mouse.move(x, y)
            mouse.down()
            mouse.move(x+20, y+20, steps=5)
            mouse.up()
            expect(handle).to_have_attribute("aria-valuenow", str(original + 20))
            handle.press("Enter")

    def test_keyboard_tabs_focus_mode_zoom_fit_and_theme(self):
        expect(self.find(".metrics-grid")).to_be_hidden()
        self.layout("metrics").press("Enter")
        expect(self.find(".metrics-grid")).to_be_visible()
        self.layout("metrics").press("Space")
        self.layout("focus").press("Enter")
        expect(self.find(".trace-list-panel")).to_be_hidden()
        expect(self.find("#environment-select")).to_be_visible()
        self.page.keyboard.press("Escape")
        expect(self.layout("focus")).to_be_focused()
        expect(self.find(".trace-list-panel")).to_be_visible()
        self.action("zoom-in").click()
        graph = self.find("#graph-scroll")
        self.assertTrue(graph.evaluate("el => el.scrollWidth > el.clientWidth"))
        self.layout("fit").press("Enter")
        self.assertTrue(graph.evaluate("el => el.scrollWidth === el.clientWidth"))
        self.find('[data-view="waterfall"]').press("ArrowRight")
        expect(self.find('[data-view="tree"]')).to_be_focused()
        self.page.keyboard.press("End")
        expect(self.find('[data-view="executions"]')).to_have_attribute("aria-selected", "true")
        self.page.keyboard.press("/")
        expect(self.find("#trace-search")).to_be_focused()
        self.page.keyboard.press("Control+k")
        expect(self.find("#command-input")).to_be_focused()
        self.page.keyboard.press("Escape")
        self.action("theme").first.click()
        expect(self.find("html")).to_have_attribute("data-theme", "dark")

    def test_metadata_account_and_demo_views(self):
        self.find(".topbar .account-switch").click()
        self.find('[data-action="use-environment-account"][data-id="conn-contoso-support"]').click()
        expect(self.find(".payload-warning")).to_be_visible()
        expect(self.find(".log-line")).to_have_count(0)
        self.find('[data-tab="exception"]').click()
        expect(self.find(".exception-stack")).to_have_count(0)
        for route in ("analytics", "overview", "scenarios", "environments", "settings", "investigations", "explorer"):
            self.find(f'.nav-item[data-route="{route}"]').click()
            expect(self.find(f'.nav-item.active[data-route="{route}"]')).to_be_visible()
            expect(self.find("main h1")).to_be_visible()

    def test_stacked_views_and_long_trace_lines(self):
        p = self.page
        p.set_viewport_size({"width": 390, "height": 844})
        expect(self.find(".investigation-panel")).to_be_hidden()
        self.find(".trace-card").first.click()
        expect(self.find(".investigation-panel")).to_be_visible()
        expect(self.find(".trace-list-panel")).to_be_hidden()
        for width in (320, 390, 768, 1024, 1366):
            p.set_viewport_size({"width": width, "height": 780})
            for mode in ("tree", "executions", "waterfall"):
                self.find(f'[data-view="{mode}"]').click()
                self.assertTrue(p.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, mode))
                for selector in ("#graph-scroll", ".inspector-content"):
                    self.assertTrue(self.find(selector).evaluate(
                        "el => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth+1"
                    ), (width, mode, selector))
        p.set_viewport_size({"width": 390, "height": 844})
        self.layout("list").click()
        expect(self.find(".trace-list-panel")).to_be_visible()
        self.layout("detail").press("Enter")
        expect(self.find(".investigation-panel")).to_be_visible()


if __name__ == "__main__":
    unittest.main(verbosity=2)
