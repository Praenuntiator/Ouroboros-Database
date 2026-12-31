"""Tier 1 E2E tests: Core Playwright Chromium UI verification — title, 5 clearances,
grayscale RGB delta, WCAG 2.1 AA contrast, OFFLINE + 8 hubs, Miraheze rendering,
zero ORB-WIKI-003, in-universe labels, 4-pane HUD, metadata/TOC/backlinks/history/hash,
and collapsible panes / media controls.
"""

from __future__ import annotations

import re
import unittest

from tests.e2e.e2e_harness import (
    CLEARANCE_ORDER_DESC,
    CLIENT_DIST_DIR,
    OUROBOROS_CATEGORIES,
    IsolatedServer,
    PlaywrightController,
    api_json,
    blend_over,
    contrast_ratio,
    http_raw,
    make_query,
    parse_css_color,
    rgb_channel_delta,
)

_RAW_JS_TEXT_RE = re.compile(r"(?:\bundefined\b|\[object Object\]|\bNaN\b)")
_RAW_WIKI_TEXT_RE = re.compile(r"(?:\{\||\[\[File:|'''|</?s>)")


class TestT1UiCore(unittest.TestCase):
    server: IsolatedServer
    pw: PlaywrightController

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = IsolatedServer(mode="cold").start()
        cls.pw = PlaywrightController().start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.pw.stop()
        cls.server.stop()

    def _select_clearance(self, page, label: str) -> None:
        combo = page.get_by_role("combobox", name="Dynamic Clearance")
        combo.select_option(label=label)
        page.wait_for_timeout(250)

    def _open_dossier_via_search(self, page, query: str, title_text: str) -> None:
        aside = page.locator("aside").first
        search = aside.get_by_role("textbox")
        search.fill(query)
        page.wait_for_timeout(450)
        # Use plain string matching via Python filter/has_text so titles containing '//' never break Playwright regex parsing.
        target_low = title_text.strip().lower()
        btn = aside.locator("button").filter(has_text=title_text).first
        if btn.count() == 0:
            buttons = aside.locator("button")
            for idx in range(buttons.count()):
                if target_low in buttons.nth(idx).inner_text().lower():
                    btn = buttons.nth(idx)
                    break
        self.assertGreater(btn.count(), 0, f"Search for {query!r} did not return dossier {title_text!r}.")
        btn.click()
        page.locator("main h1").wait_for(state="visible", timeout=8000)
        page.wait_for_timeout(250)

    def test_app_title_and_header_banner(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self.assertEqual(sess.page.title(), "OUROBOROS DATABASE")
            header_text = sess.page.locator("header").inner_text()
            self.assertIn("OUROBOROS DATABASE", header_text)
            self.assertRegex(header_text, r"\d+\s+FILES")
            self.assertRegex(header_text, r"\d{2}:\d{2}:\d{2}Z")
            self.assertEqual(sess.errors(), [])

    def test_five_dynamic_clearances_descending(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            combo = sess.page.get_by_role("combobox", name="Dynamic Clearance")
            options = combo.locator("option").all_inner_texts()
            cleaned = [opt.strip() for opt in options]
            self.assertEqual(cleaned, CLEARANCE_ORDER_DESC)
            self.assertEqual(sess.errors(), [])

    def test_grayscale_monochrome_and_wcag_aa_contrast(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            tokens = sess.page.evaluate(
                """() => {
                    const cs = getComputedStyle(document.documentElement);
                    const keys = [
                        '--bg-root', '--bg-panel', '--bg-elevated', '--bg-hover',
                        '--border-subtle', '--border-strong',
                        '--text-primary', '--text-secondary', '--text-muted', '--accent'
                    ];
                    const out = {};
                    for (const k of keys) out[k] = cs.getPropertyValue(k).trim();
                    return out;
                }"""
            )
            parsed = {}
            for k, v in tokens.items():
                c = parse_css_color(v)
                self.assertIsNotNone(c, f"Could not parse CSS token {k}: {v!r}")
                assert c is not None
                parsed[k] = c[:3]
                delta = rgb_channel_delta(c[:3])
                self.assertLessEqual(
                    delta,
                    12,
                    f"CSS token {k}={v} violates monochrome grayscale delta <= 12 (got {delta}).",
                )

            bg_keys = ("--bg-root", "--bg-panel", "--bg-elevated", "--bg-hover")
            fg_keys = ("--accent", "--text-primary", "--text-secondary", "--text-muted")
            failing_pairs = []
            for fg in fg_keys:
                for bg in bg_keys:
                    ratio = contrast_ratio(parsed[fg], parsed[bg])
                    if ratio < 4.5:
                        failing_pairs.append(f"{fg}({tokens[fg]}) on {bg}({tokens[bg]}) = {ratio:.2f}:1")
            self.assertEqual(
                failing_pairs,
                [],
                "WCAG 2.1 AA contrast failures (<4.5:1):\n" + "\n".join(failing_pairs),
            )

            # Sample computed colors on live DOM regions for grayscale compliance.
            dom_colors = sess.page.evaluate(
                """() => {
                    const sels = ['header', 'main', 'aside', 'footer', 'main h1', 'header button'];
                    const colors = [];
                    for (const sel of sels) {
                        for (const el of document.querySelectorAll(sel)) {
                            const cs = getComputedStyle(el);
                            colors.push([sel, 'color', cs.color]);
                            colors.push([sel, 'bg', cs.backgroundColor]);
                        }
                    }
                    return colors;
                }"""
            )
            for sel, prop, raw_color in dom_colors:
                c = parse_css_color(raw_color)
                if not c or c[3] == 0:
                    continue
                rgb = blend_over(c, parsed["--bg-root"]) if c[3] < 1.0 else c[:3]
                delta = rgb_channel_delta(rgb)
                self.assertLessEqual(
                    delta,
                    12,
                    f"Non-grayscale rendered color on {sel} ({prop}): {raw_color} delta={delta}",
                )
            self.assertEqual(sess.errors(), [])

    def test_offline_front_page_eight_hubs_and_live_counts(self) -> None:
        _, _, api_body = api_json(self.server.url, make_query("/api/entries", clearance=5))
        all_entries = api_body["entries"]

        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "OFFLINE")
            main_text = sess.page.locator("main").inner_text()
            self.assertIn("Ouroboros Database", main_text)

            for cat in OUROBOROS_CATEGORIES:
                with self.subTest(hub=cat):
                    # Avoid '//' inside Playwright regex role selector (breaks Prime//Omega Hub).
                    hub_btn = None
                    btns = sess.page.locator("main button")
                    for idx in range(btns.count()):
                        txt = btns.nth(idx).inner_text().strip()
                        if txt.lower().startswith(cat.lower()) and re.search(r"\d+\s+FILES", txt):
                            hub_btn = btns.nth(idx)
                            break
                    self.assertIsNotNone(hub_btn, f"Hub box for {cat!r} not visible on OFFLINE.")
                    assert hub_btn is not None
                    self.assertTrue(hub_btn.is_visible(), f"Hub box for {cat!r} not visible on OFFLINE.")
                    btn_text = hub_btn.inner_text()
                    m = re.search(r"(\d+)\s+FILES", btn_text)
                    self.assertIsNotNone(m, f"No file count badge on hub button {btn_text!r}")
                    assert m is not None
                    badge_count = int(m.group(1))

                    hub_btn.click()
                    sess.page.wait_for_timeout(250)
                    self.assertEqual(sess.page.locator("main h1").inner_text().strip(), cat)
                    if cat == "Incidents":
                        inc_buttons = sess.page.locator("main button").all_inner_texts()
                        # Ignore the single top-nav back button if titled OFFLINE; ensure no link box lists OFFLINE.
                        self.assertFalse(
                            any(t.strip().startswith("OFFLINE") and "FILES" in t for t in inc_buttons)
                        )
                    # Check badge count aligns sensibly with API entries in category (excluding hub/OFFLINE).
                    cat_entries = [
                        e
                        for e in all_entries
                        if e["category"] == cat
                        and e["id"] != "Ouroboros Database"
                        and e["title"].strip().lower() != cat.lower()
                        and not (
                            e.get("isHub")
                            and e.get("parentHubId")
                            and e.get("parentHubId") != "Ouroboros Database"
                        )
                    ]
                    self.assertEqual(
                        badge_count,
                        len(cat_entries),
                        f"Hub badge count for {cat} ({badge_count}) != API dossier count ({len(cat_entries)}).",
                    )

                    # Return to OFFLINE front page.
                    sess.page.locator("main").get_by_role("button", name="OFFLINE").first.click()
                    sess.page.wait_for_timeout(200)
            self.assertEqual(sess.errors(), [])

    def test_category_chips_and_incidents_excludes_offline(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            aside = sess.page.locator("aside").first
            for label in ["All Files", *OUROBOROS_CATEGORIES]:
                chip = aside.get_by_role("button", name=label, exact=True)
                self.assertTrue(chip.is_visible(), f"Missing category chip: {label}")

            aside.get_by_role("button", name="Incidents", exact=True).click()
            sess.page.wait_for_timeout(350)
            rail_text = aside.inner_text()
            self.assertNotRegex(
                rail_text,
                r"\bOFFLINE\b",
                "Incidents category chip list must exclude the OFFLINE front page.",
            )
            self.assertEqual(sess.errors(), [])

    def test_miraheze_rendering_headings_lists_tables_figures_lightbox(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            self._open_dossier_via_search(sess.page, "Znac", "Znac")
            sess.page.wait_for_timeout(400)

            main = sess.page.locator("main")
            self.assertEqual(main.locator("h1").inner_text().strip(), "Znac")
            main_text = main.inner_text()

            # Headings should be semantic and zero raw ##### markdown leaked.
            self.assertFalse("#####" in main_text, "Raw ##### heading syntax rendered literally in Znac.")
            self.assertGreater(main.locator("h2").count(), 0, "Expected semantic <h2> elements for boxed sections.")

            # *no-space bullets must not leak literally as raw lines starting with '*'.
            raw_star_lines = [
                ln.strip()
                for ln in main_text.splitlines()
                if re.match(r"^\*[A-Za-z0-9]", ln.strip())
            ]
            self.assertEqual(raw_star_lines, [], f"Raw *no-space bullets visible: {raw_star_lines[:5]}")
            self.assertGreater(main.locator("ul li, ol li").count(), 0, "Expected semantic <ul>/<li> or <ol>/<li> lists.")

            # Tables should render as HTML <table> elements.
            self.assertGreater(main.locator("table").count(), 0, "Expected semantic <table> rendering on Znac.")

            # Images must load cleanly inside <figure> with <figcaption> and open lightbox dialog on click.
            imgs = main.locator("img")
            self.assertGreater(imgs.count(), 0, "Expected images inside Znac dossier.")
            for i in range(imgs.count()):
                loaded = imgs.nth(i).evaluate("el => el.complete && el.naturalWidth > 0")
                self.assertTrue(loaded, f"Image #{i} in Znac failed to load.")

            self.assertGreater(
                main.locator("figure figcaption").count(),
                0,
                "Expected <figure>/<figcaption> captions on Znac media.",
            )

            main.locator("figure img, img").first.click()
            sess.page.wait_for_timeout(200)
            dialog = sess.page.get_by_role("dialog")
            self.assertTrue(dialog.is_visible(), "Clicking dossier image should open lightbox dialog.")
            sess.page.keyboard.press("Escape")
            sess.page.wait_for_timeout(200)
            self.assertEqual(dialog.count(), 0, "Escape should close image lightbox dialog.")
            self.assertEqual(sess.errors(), [])

    def test_miraheze_inline_formatting_bold_italic_and_hr(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Outer Ouroboros")
            self._open_dossier_via_search(sess.page, "Homo sapien subterraneus", "Homo sapien subterraneus")
            main = sess.page.locator("main")
            text = main.inner_text()

            self.assertNotIn("____", text, "Raw ____ rule visible instead of <hr>.")
            self.assertNotRegex(
                text,
                r"\*\*\*[^*]+\*\*\*",
                "Raw ***bold+italic*** markers rendered literally.",
            )
            self.assertNotRegex(
                text,
                r"~~[^~]+~~",
                "Raw ~~strikethrough~~ markers rendered literally.",
            )
            bold_italic_count = main.locator("strong em, em strong").count()
            self.assertGreater(
                bold_italic_count,
                0,
                "Expected semantic <strong><em> or <em><strong> inline formatting.",
            )
            self.assertEqual(sess.errors(), [])

    def test_zero_raw_js_notations_and_wikitext_in_dom(self) -> None:
        dossiers = [
            ("OFFLINE", "OFFLINE"),
            ("Prime//Omega Hub", "Prime//Omega Hub"),
            ("Systems", "Systems"),
            ("Znac", "Znac"),
        ]
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Administrator")
            for q, title in dossiers:
                with self.subTest(dossier=title):
                    if title != "OFFLINE":
                        self._open_dossier_via_search(sess.page, q, title)
                    body_text = sess.page.locator("main").inner_text()
                    self.assertIsNone(_RAW_JS_TEXT_RE.search(body_text), f"Raw JS token in {title}.")
                    self.assertIsNone(_RAW_WIKI_TEXT_RE.search(body_text), f"Raw wikitext in {title}.")
            self.assertEqual(sess.errors(), [])

    def test_zero_orb_wiki_003_in_dom_and_served_js_bundle(self) -> None:
        assets_dir = CLIENT_DIST_DIR / "assets"
        js_files = sorted(assets_dir.glob("*.js"))
        self.assertGreater(len(js_files), 0)
        for jf in js_files:
            status, _, data = http_raw(self.server.url, f"/assets/{jf.name}")
            self.assertEqual(status, 200)
            self.assertFalse(
                any(tok in data.decode("utf-8", errors="replace") for tok in ("ORB-WIKI-003", "OBDT-WIKI-003")),
                f"Residual ORB-WIKI-003/OBDT-WIKI-003 found in served client bundle {jf.name}.",
            )

        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self.assertFalse(
                any(tok in sess.page.content() for tok in ("ORB-WIKI-003", "OBDT-WIKI-003")),
                "Residual ORB-WIKI-003/OBDT-WIKI-003 found in rendered HTML/DOM.",
            )
            self.assertEqual(sess.errors(), [])

    def test_in_universe_labels_no_ooc_chrome(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)

            # ArchiveIndexRail must not expose wiki/discord/local source tags.
            rail_text = sess.page.locator("aside").first.inner_text()
            self.assertNotRegex(rail_text, re.compile(r"\b(MIRAHEZE|DISCORD|LOCAL)\b", re.IGNORECASE))

            # TopTelemetryBar tooltips/titles must be strictly in-universe.
            header_attrs = sess.page.evaluate(
                """() => [...document.querySelectorAll('header [title], header [aria-label]')].map(
                    el => (el.getAttribute('title') || '') + ' ' + (el.getAttribute('aria-label') || '')
                ).join(' ')"""
            )
            self.assertNotRegex(
                header_attrs,
                re.compile(r"\b(miraheze|discord)\b", re.IGNORECASE),
                "TopTelemetryBar contains OOC platform names in tooltip/aria-label.",
            )

            # CLI help must describe commands in-universe.
            cli_input = sess.page.locator("main form input[type='text']")
            cli_input.fill("help")
            cli_input.press("Enter")
            sess.page.wait_for_timeout(200)
            main_text = sess.page.locator("main").inner_text()
            self.assertNotRegex(
                main_text,
                re.compile(r"\b(miraheze|discord)\b", re.IGNORECASE),
                "CLI help output contains OOC platform names.",
            )

            # IngestModal must use role="dialog", aria-modal="true", and in-universe labels.
            sess.page.locator("header").get_by_role("button", name=re.compile("INGEST", re.IGNORECASE)).click()
            sess.page.wait_for_timeout(200)
            dialog = sess.page.get_by_role("dialog")
            self.assertTrue(dialog.is_visible(), "IngestModal should expose role='dialog'.")
            self.assertEqual(dialog.get_attribute("aria-modal"), "true")
            modal_text = dialog.inner_text()
            self.assertNotRegex(
                modal_text,
                re.compile(r"\b(miraheze|discord)\b", re.IGNORECASE),
                "IngestModal contains OOC platform labels.",
            )
            sess.page.keyboard.press("Escape")
            self.assertEqual(sess.errors(), [])

    def test_simultaneous_four_pane_hud_at_1440x900(self) -> None:
        with self.pw.new_session(viewport=(1440, 900)) as sess:
            sess.goto_and_wait(self.server.url)
            header_box = sess.page.locator("header").bounding_box()
            left_aside_box = sess.page.locator("aside").nth(0).bounding_box()
            main_box = sess.page.locator("main").bounding_box()
            right_aside_box = sess.page.locator("aside").nth(1).bounding_box()
            footer_box = sess.page.locator("footer").bounding_box()

            for name, box in [
                ("header", header_box),
                ("left_aside", left_aside_box),
                ("main", main_box),
                ("right_aside", right_aside_box),
                ("footer", footer_box),
            ]:
                self.assertIsNotNone(box, f"HUD pane {name} missing bounding box.")
                assert box is not None
                self.assertGreater(box["width"], 0, f"HUD pane {name} has zero width.")
                self.assertGreater(box["height"], 0, f"HUD pane {name} has zero height.")

            scroll_w = sess.page.evaluate("() => document.documentElement.scrollWidth")
            self.assertLessEqual(scroll_w, 1440, f"Horizontal overflow at 1440x900: {scroll_w}")
            self.assertEqual(sess.page.locator("footer canvas").count(), 1)
            self.assertEqual(sess.page.locator("footer audio").count(), 1)
            self.assertTrue(sess.page.locator("main form input[type='text']").is_visible())
            self.assertEqual(sess.errors(), [])

    def test_govt_db_metadata_toc_backlinks_history_and_hash(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Administrator")
            self._open_dossier_via_search(sess.page, "Znac", "Znac")

            main = sess.page.locator("main")
            main_text = main.inner_text()
            self.assertNotEqual(
                sess.page.evaluate("() => window.location.hash"),
                "",
                "Expected URL hash routing to update on dossier navigation.",
            )
            self.assertGreater(
                main.locator("nav").count(),
                0,
                "Expected collapsible TOC <nav> for multi-section dossier.",
            )
            self.assertRegex(
                main_text,
                re.compile(r"REFERENCED BY", re.IGNORECASE),
                "Expected REFERENCED BY backlinks panel.",
            )
            # Check structured metadata header card labels.
            self.assertRegex(
                main_text,
                re.compile(r"(CLASSIFICATION|STATUS|AFFILIATION|ORIGIN|CLEARANCE)", re.IGNORECASE),
            )
            # Check Back / Forward history controls exist.
            back_btn = main.get_by_role("button", name=re.compile(r"back|prev", re.IGNORECASE))
            self.assertGreater(back_btn.count(), 0, "Expected Back history control in dossier workspace.")
            self.assertEqual(sess.errors(), [])

    def test_collapsible_panes_and_media_controls(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            # Check collapse toggles exist for sidebar, video viewport, and CLI shell.
            collapse_buttons = sess.page.locator(
                "button[aria-label*='collapse' i], button[title*='collapse' i], "
                "button[aria-label*='toggle' i], button[title*='toggle' i], "
                "button[aria-label*='hide' i], button[title*='hide' i]"
            )
            self.assertGreaterEqual(
                collapse_buttons.count(),
                3,
                "Expected collapse toggles for ArchiveIndexRail, VideoViewport, and Command Shell.",
            )
            # VideoViewport seek/fullscreen accessible controls.
            video_aside = sess.page.locator("aside").nth(1)
            fullscreen_btn = video_aside.locator(
                "button[aria-label*='fullscreen' i], button[title*='fullscreen' i]"
            )
            self.assertGreater(fullscreen_btn.count(), 0, "Expected fullscreen control in VideoViewport.")
            self.assertGreater(
                video_aside.locator("input[type='range']").count(),
                0,
                "Expected seek range control in VideoViewport.",
            )
            # AudioDeck mute + queue drawer controls.
            footer = sess.page.locator("footer")
            mute_btn = footer.locator("button[aria-label*='mute' i], button[title*='mute' i]")
            queue_btn = footer.locator("button[aria-label*='queue' i], button[title*='queue' i]")
            self.assertGreater(mute_btn.count(), 0, "Expected mute control in AudioDeck.")
            self.assertGreater(queue_btn.count(), 0, "Expected queue drawer control in AudioDeck.")
            self.assertEqual(sess.errors(), [])


if __name__ == "__main__":
    unittest.main()
