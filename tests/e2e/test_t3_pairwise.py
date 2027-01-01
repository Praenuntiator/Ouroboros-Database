"""Tier 3 E2E tests: 22 pairwise cross-feature combinations spanning API filtering,
hub/rail sync, clearance transitions, CLI/UI sync, debounce/abort race handling,
backlink clearance math, pane collapse + AudioDeck persistence, hash routing,
IngestModal, cache freshness re-seed, and post-ingest search.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import time
import unittest
import urllib.parse

from tests.e2e.e2e_harness import (
    IsolatedServer,
    PlaywrightController,
    api_json,
    make_query,
)

_BL_TARGET = {
    "id": "SYNTH-BL-TARGET",
    "title": "Synthetic Backlink Hub Target",
    "source": "DISCORD",
    "clearance": 1,
    "category": "Locations",
    "timestamp": "[REDACTED]",
    "authorNode": "OUROBOROS DATABASE",
    "summary": "Referenced by both L1 and L5 dossiers to test restrictedBacklinkCount.",
    "bodyMarkdown": "## Overview\n\nTarget dossier for backlink clearance verification.",
    "tags": ["backlink-target"],
    "media": [],
}

_BL_REF_L1 = {
    "id": "SYNTH-BL-L1",
    "title": "Synthetic L1 Referrer",
    "source": "DISCORD",
    "clearance": 1,
    "category": "Communications",
    "timestamp": "[REDACTED]",
    "authorNode": "OUROBOROS DATABASE",
    "summary": "Public referrer linking to Synthetic Backlink Hub Target.",
    "bodyMarkdown": "## Ref\n\nSee [[Synthetic Backlink Hub Target]].",
    "tags": ["backlink-ref"],
    "media": [],
}

_BL_REF_L5 = {
    "id": "SYNTH-BL-L5",
    "title": "Synthetic L5 Referrer",
    "source": "DISCORD",
    "clearance": 5,
    "category": "Incidents",
    "timestamp": "[REDACTED]",
    "authorNode": "OUROBOROS DATABASE",
    "summary": "Classified L5 referrer linking to Synthetic Backlink Hub Target.",
    "bodyMarkdown": "## Ref\n\nClassified sighting at [[Synthetic Backlink Hub Target]].",
    "tags": ["backlink-ref"],
    "media": [],
}


class TestT3Pairwise(unittest.TestCase):
    server: IsolatedServer
    pw: PlaywrightController

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = IsolatedServer(
            mode="cold",
            extra_entries=[_BL_TARGET, _BL_REF_L1, _BL_REF_L5],
        ).start()
        cls.pw = PlaywrightController().start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.pw.stop()
        cls.server.stop()

    def _select_clearance(self, page, label: str) -> None:
        page.get_by_role("combobox", name="Dynamic Clearance").select_option(label=label)
        page.wait_for_timeout(250)

    def _open_via_search(self, page, query: str, title: str) -> None:
        aside = page.locator("aside").first
        aside.get_by_role("textbox").fill(query)
        page.wait_for_timeout(450)
        aside.get_by_role("button", name=re.compile(re.escape(title), re.IGNORECASE)).first.click()
        page.locator("main h1").wait_for(state="visible", timeout=8000)
        page.wait_for_timeout(250)

    # 1. source x category x q x clearance matrix
    def test_01_pair_source_x_category_x_q_x_clearance_matrix(self) -> None:
        cases = [
            {"source": "DISCORD", "category": "Locations", "q": "Heredia", "clearance": 3},
            {"source": "MIRAHEZE", "category": "Systems", "q": "Znac", "clearance": 2},
            {"source": "MIRAHEZE", "category": "Incidents", "q": "", "clearance": 1},
            {"source": "LOCAL", "category": "Incidents", "q": "", "clearance": 1},
            {"source": "LOCAL", "category": "Communications", "q": "", "clearance": 1},
            {"source": "DISCORD", "category": "Entities", "q": "Muse", "clearance": 2},
            {"source": "DISCORD", "category": "Entities", "q": "Muse", "clearance": 4},
            {"source": "DISCORD", "category": "Factions", "q": "AMP", "clearance": 5},
        ]
        for params in cases:
            with self.subTest(**params):
                st, _, body = api_json(self.server.url, make_query("/api/entries", **params))
                self.assertEqual(st, 200)
                for e in body["entries"]:
                    self.assertEqual(e["source"], params["source"])
                    self.assertEqual(e["category"], params["category"])
                    if params["category"] == "Incidents":
                        self.assertNotEqual(e["id"], "Ouroboros Database")
                    self.assertEqual(bool(e.get("locked", False)), e["clearance"] > params["clearance"])

    # 2. OFFLINE hub click syncs ArchiveIndexRail chip
    def test_02_pair_offline_hub_click_syncs_rail_chip(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            sess.page.locator("main").get_by_role("button", name=re.compile(r"^Locations\b", re.I)).first.click()
            sess.page.wait_for_timeout(300)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Locations")
            chip = sess.page.locator("aside").first.get_by_role("button", name="Locations", exact=True)
            is_synced = chip.evaluate(
                """el => el.getAttribute('aria-pressed') === 'true'
                    || el.getAttribute('aria-selected') === 'true'
                    || el.dataset.active === 'true'
                    || getComputedStyle(el).backgroundColor === 'rgb(236, 236, 239)'"""
            )
            self.assertTrue(is_synced, "Clicking Locations hub on OFFLINE should sync ArchiveIndexRail chip active state.")
            self.assertEqual(sess.errors(), [])

    # 3. Clearance downgrade & upgrade while viewing L3 dossier
    def test_03_pair_clearance_downgrade_and_upgrade_viewing_l4(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Inner Ouroboros")
            self._open_via_search(sess.page, "⸿-❉", "Glaciō Apollyōn")
            main_unlocked = sess.page.locator("main").inner_text()
            self.assertNotIn("ACCESS DENIED", main_unlocked)

            self._select_clearance(sess.page, "Member")
            main_locked = sess.page.locator("main").inner_text()
            self.assertIn("ACCESS DENIED", main_locked)

            self._select_clearance(sess.page, "Inner Ouroboros")
            main_restored = sess.page.locator("main").inner_text()
            self.assertNotIn("ACCESS DENIED", main_restored)
            self.assertEqual(sess.errors(), [])

    # 4. CLI auth syncs TopTelemetryBar dropdown
    def test_04_pair_cli_auth_syncs_top_telemetry_dropdown(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            cli = sess.page.locator("main form input[type='text']")
            combo = sess.page.get_by_role("combobox", name="Dynamic Clearance")

            cli.fill("auth Administrator")
            cli.press("Enter")
            sess.page.wait_for_timeout(200)
            self.assertEqual(combo.input_value(), "5")

            cli.fill("auth Visitor")
            cli.press("Enter")
            sess.page.wait_for_timeout(200)
            self.assertEqual(combo.input_value(), "1")
            self.assertEqual(sess.errors(), [])

    # 5. CLI search syncs ArchiveIndexRail input
    def test_05_pair_cli_search_syncs_rail_input(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            cli = sess.page.locator("main form input[type='text']")
            cli.fill("search heredia")
            cli.press("Enter")
            sess.page.wait_for_timeout(350)
            rail_input = sess.page.locator("aside").first.get_by_role("textbox")
            self.assertEqual(rail_input.input_value().lower(), "heredia")
            self.assertEqual(sess.errors(), [])

    # 6. Rapid typing debounce & abort race guard
    def test_06_pair_rapid_typing_search_debounce_and_race_guard(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            requested_queries: list[str] = []

            def handle_entries(route):
                url = route.request.url
                if "q=zzzz_slow" in url:
                    requested_queries.append("zzzz_slow")
                    time.sleep(0.6)
                elif "q=Znac" in url:
                    requested_queries.append("Znac")
                route.continue_()

            sess.page.route("**/api/entries?*", handle_entries)
            search = sess.page.locator("aside").first.get_by_role("textbox")
            search.fill("zzzz_slow")
            sess.page.wait_for_timeout(40)
            search.fill("Znac")
            sess.page.wait_for_timeout(900)
            rail_text = sess.page.locator("aside").first.inner_text()
            self.assertIn("Znac", rail_text, "Stale delayed search response overwrote latest 'Znac' query.")
            self.assertEqual(sess.errors(), [])

    # 7. Backlink clearance filtering exact math
    def test_07_pair_backlink_clearance_filtering_exact_math(self) -> None:
        st1, _, b1 = api_json(self.server.url, "/api/entries/SYNTH-BL-TARGET?clearance=1")
        self.assertEqual(st1, 200)
        e1 = b1["entry"]
        self.assertIn("referencedBy", e1, "Missing referencedBy array.")
        ids_l1 = {r["id"] for r in e1["referencedBy"]}
        self.assertIn("SYNTH-BL-L1", ids_l1)
        self.assertNotIn("SYNTH-BL-L5", ids_l1, "L5 referrer must not leak in L1 referencedBy.")
        self.assertEqual(e1.get("restrictedBacklinkCount"), 1)

        st5, _, b5 = api_json(self.server.url, "/api/entries/SYNTH-BL-TARGET?clearance=5")
        self.assertEqual(st5, 200)
        e5 = b5["entry"]
        ids_l5 = {r["id"] for r in e5["referencedBy"]}
        self.assertTrue({"SYNTH-BL-L1", "SYNTH-BL-L5"}.issubset(ids_l5))
        self.assertEqual(e5.get("restrictedBacklinkCount"), 0)

    # 8. Backlink / link click navigation + Back/Forward history
    def test_08_pair_navigation_history_back_and_forward(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            sess.page.locator("main").get_by_role("button", name=re.compile(r"^Systems\b", re.I)).first.click()
            sess.page.wait_for_timeout(250)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Systems")
            sess.page.locator("main").get_by_role("button", name=re.compile(r"Znac", re.I)).first.click()
            sess.page.wait_for_timeout(250)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Znac")

            back_btn = sess.page.locator("main").get_by_role("button", name=re.compile(r"^back\b|prev", re.I))
            self.assertGreater(back_btn.count(), 0, "Expected Back history button in dossier workspace.")
            back_btn.first.click()
            sess.page.wait_for_timeout(250)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Systems")

            fwd_btn = sess.page.locator("main").get_by_role("button", name=re.compile(r"^forward\b|next", re.I))
            self.assertGreater(fwd_btn.count(), 0, "Expected Forward history button in dossier workspace.")
            fwd_btn.first.click()
            sess.page.wait_for_timeout(250)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Znac")
            self.assertEqual(sess.errors(), [])

    # 9. Collapsible panes keep AudioDeck mounted across navigation
    def test_09_pair_collapsible_panes_keep_audio_deck_mounted(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            sess.page.evaluate(
                """() => {
                    window.__audio_el = document.querySelector('footer audio');
                    window.__canvas_el = document.querySelector('footer canvas');
                }"""
            )
            self._open_via_search(sess.page, "Systems", "Systems")
            collapse_btn = sess.page.locator(
                "button[aria-label*='collapse' i], button[title*='collapse' i]"
            ).first
            self.assertGreater(
                sess.page.locator("button[aria-label*='collapse' i], button[title*='collapse' i]").count(),
                0,
                "Expected collapsible pane toggle buttons.",
            )
            collapse_btn.click()
            sess.page.wait_for_timeout(200)
            self._open_via_search(sess.page, "Znac", "Znac")
            same = sess.page.evaluate(
                """() => window.__audio_el === document.querySelector('footer audio')
                    && window.__canvas_el === document.querySelector('footer canvas')"""
            )
            self.assertTrue(same, "AudioDeck <audio>/<canvas> remounted during pane toggle/navigation.")
            self.assertEqual(sess.errors(), [])

    # 10. IngestModal open/close/Escape and zero OOC labels
    def test_10_pair_ingest_modal_open_close_escape_and_labels(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            ingest_btn = sess.page.locator("header").get_by_role("button", name=re.compile("INGEST", re.I))
            ingest_btn.click()
            sess.page.wait_for_timeout(200)
            dialog = sess.page.get_by_role("dialog")
            self.assertTrue(dialog.is_visible())
            self.assertNotRegex(dialog.inner_text(), r"\b(miraheze|discord)\b")
            sess.page.keyboard.press("Escape")
            sess.page.wait_for_timeout(200)
            self.assertEqual(dialog.count(), 0)
            self.assertEqual(sess.errors(), [])

    # 11. CLI open x dropdown clearance elevation
    def test_11_pair_cli_open_and_dropdown_clearance_gate(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Visitor")
            cli = sess.page.locator("main form input[type='text']")
            cli.fill("open Recording: Gap")
            cli.press("Enter")
            sess.page.wait_for_timeout(250)
            self.assertIn("ACCESS DENIED", sess.page.locator("main").inner_text())
            self._select_clearance(sess.page, "Administrator")
            self.assertNotIn("ACCESS DENIED", sess.page.locator("main").inner_text())
            self.assertEqual(sess.errors(), [])

    # 12. Search query x category chip intersection
    def test_12_pair_search_query_plus_category_chip_intersection(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            aside = sess.page.locator("aside").first
            aside.get_by_role("button", name="Locations", exact=True).click()
            aside.get_by_role("textbox").fill("Heredia")
            sess.page.wait_for_timeout(450)
            self.assertIn("Heredia", aside.inner_text())
            aside.get_by_role("button", name="Factions", exact=True).click()
            sess.page.wait_for_timeout(450)
            self.assertNotRegex(aside.inner_text(), r"Heredia\s+.*Locations")
            self.assertEqual(sess.errors(), [])

    # 13. Search shows dossier ID and snippet without source badges
    def test_13_pair_search_shows_id_and_snippet_no_source_badges(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            aside = sess.page.locator("aside").first
            aside.get_by_role("textbox").fill("Znac")
            sess.page.wait_for_timeout(450)
            rail_text = aside.inner_text()
            self.assertIn("⌺-⚚", rail_text, "Search results should display dossier ID.")
            self.assertNotRegex(rail_text, r"\b(MIRAHEZE|DISCORD|LOCAL)\b")
            self.assertEqual(sess.errors(), [])

    # 14. Systems hub x Timeline Alpha, Daeya x Oath navigation
    def test_14_pair_systems_hub_timeline_and_oath(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            sess.page.locator("main").get_by_role("button", name=re.compile(r"^Systems\b", re.I)).first.click()
            sess.page.wait_for_timeout(250)
            oath_btn = sess.page.locator("main").get_by_role("button", name=re.compile(r"^Oath\b", re.I)).first
            self.assertTrue(oath_btn.is_visible())
            self.assertFalse(oath_btn.is_disabled(), "Oath link on Systems hub must be resolved (not disabled UNARCHIVED).")
            timeline_btn = sess.page.locator("main").get_by_role(
                "button", name=re.compile(r"Timeline Alpha,\s*Daeya", re.I)
            )
            self.assertGreater(timeline_btn.count(), 0, "Systems hub should link [[Timeline Alpha, Daeya]].")
            self.assertEqual(sess.errors(), [])

    # 15. Cache freshness re-seed in seeded mode when source mtime/content changes
    def test_15_pair_cache_freshness_reseed_on_source_mtime_change(self) -> None:
        srv1 = IsolatedServer(mode="seeded", keep_temp=True).start()
        tmp_dir = srv1.data_dir
        assert tmp_dir is not None
        try:
            _, _, st_before = api_json(srv1.url, "/api/system/status")
            srv1.stop()

            discord_file = tmp_dir / "discord-entries.json"
            entries_cache = tmp_dir / "entries.json"
            data = json.loads(discord_file.read_text(encoding="utf-8"))
            data.append(
                {
                    "id": "SYNTH-FRESHNESS-001",
                    "title": "Freshness Re-seed Sentinel",
                    "source": "DISCORD",
                    "clearance": 1,
                    "category": "Communications",
                    "timestamp": "[REDACTED]",
                    "authorNode": "OUROBOROS DATABASE",
                    "summary": "Added after cache creation to verify staleness detection.",
                    "bodyMarkdown": "## Sentinel\n\nCache freshness verified.",
                    "tags": ["sentinel"],
                    "media": [],
                }
            )
            discord_file.write_text(json.dumps(data, indent=2), encoding="utf-8")
            old_ts = time.time() - 120
            os.utime(entries_cache, (old_ts, old_ts))
            new_ts = time.time()
            os.utime(discord_file, (new_ts, new_ts))

            with IsolatedServer(data_dir=tmp_dir) as srv2:
                _, _, st_after = api_json(srv2.url, "/api/system/status")
                st_get, _, _ = api_json(srv2.url, "/api/entries/SYNTH-FRESHNESS-001?clearance=1")
                self.assertEqual(
                    st_after["totalEntries"],
                    st_before["totalEntries"] + 1,
                    "Store failed to detect stale entries.json and re-seed from newer discord-entries.json.",
                )
                self.assertEqual(st_get, 200)
        finally:
            srv1.stop()
            shutil.rmtree(tmp_dir, ignore_errors=True)

    # 16. Clearance x wikiFiles redaction on ⸿-⍙ (1959-10-11, L2)
    def test_16_pair_clearance_x_wikifiles_l1_vs_l4(self) -> None:
        id_enc = urllib.parse.quote("⸿-⍙", safe="")
        _, _, r1 = api_json(self.server.url, f"/api/entries/{id_enc}?clearance=1")
        _, _, r4 = api_json(self.server.url, f"/api/entries/{id_enc}?clearance=4")
        self.assertTrue(r1["entry"]["locked"])
        self.assertFalse(bool(r1["entry"].get("wikiFiles")), "L1 leaked wikiFiles on ⸿-⍙.")
        self.assertFalse(r4["entry"]["locked"])
        self.assertGreater(len(r4["entry"].get("wikiFiles") or []), 0)

    # 17. Direct URL hash routing x clearance gating
    def test_17_pair_hash_routing_direct_load_x_clearance(self) -> None:
        host_enc = urllib.parse.quote("⸿-Ħ", safe="")
        with self.pw.new_session() as sess:
            sess.goto_and_wait(f"{self.server.url}/#{host_enc}")
            sess.page.wait_for_timeout(350)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Host")
            self.assertIn("ACCESS DENIED", sess.page.locator("main").inner_text())
            self._select_clearance(sess.page, "Administrator")
            self.assertNotIn("ACCESS DENIED", sess.page.locator("main").inner_text())
            self.assertEqual(sess.errors(), [])

    # 18. CLI clear x history recall
    def test_18_pair_cli_clear_preserves_history(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            cli = sess.page.locator("main form input[type='text']")
            cli.fill("status")
            cli.press("Enter")
            sess.page.wait_for_timeout(150)
            cli.fill("clear")
            cli.press("Enter")
            sess.page.wait_for_timeout(150)
            cli.press("ArrowUp")
            self.assertEqual(cli.input_value(), "clear")
            cli.press("ArrowUp")
            self.assertEqual(cli.input_value(), "status")
            self.assertEqual(sess.errors(), [])

    # 19. Collapsing VideoViewport expands main reader width
    def test_19_pair_video_viewport_collapse_expands_main(self) -> None:
        with self.pw.new_session(viewport=(1440, 900)) as sess:
            sess.goto_and_wait(self.server.url)
            before_box = sess.page.locator("main").bounding_box()
            assert before_box is not None
            video_aside = sess.page.locator("aside").nth(1)
            toggle = video_aside.locator(
                "button[aria-label*='collapse' i], button[title*='collapse' i], "
                "button[aria-label*='hide' i], button[title*='hide' i]"
            ).first
            self.assertGreater(
                video_aside.locator(
                    "button[aria-label*='collapse' i], button[title*='collapse' i], "
                    "button[aria-label*='hide' i], button[title*='hide' i]"
                ).count(),
                0,
                "Expected collapse button inside VideoViewport.",
            )
            toggle.click()
            sess.page.wait_for_timeout(250)
            after_box = sess.page.locator("main").bounding_box()
            assert after_box is not None
            self.assertGreaterEqual(after_box["width"] - before_box["width"], 150)
            self.assertEqual(sess.errors(), [])

    # 20. Lightbox open x Escape preserves active dossier
    def test_20_pair_lightbox_escape_keeps_dossier(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            self._open_via_search(sess.page, "Znac", "Znac")
            sess.page.locator("main figure img, main img").first.click()
            sess.page.wait_for_timeout(200)
            dialog = sess.page.get_by_role("dialog")
            self.assertTrue(dialog.is_visible())
            img_ok = dialog.locator("img").first.evaluate("el => el.complete && el.naturalWidth > 0")
            self.assertTrue(img_ok)
            sess.page.keyboard.press("Escape")
            sess.page.wait_for_timeout(200)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Znac")
            self.assertEqual(sess.errors(), [])

    # 21. Alias lookup x clearance gating
    def test_21_pair_alias_lookup_x_clearance_gating(self) -> None:
        st1, _, b1 = api_json(self.server.url, "/api/entries/matter%20examination%20(%23005)?clearance=1")
        st3, _, b3 = api_json(self.server.url, "/api/entries/matter%20examination%20(%23005)?clearance=3")
        self.assertEqual(st1, 200)
        self.assertEqual(st3, 200)
        self.assertTrue(b1["entry"]["locked"])
        self.assertEqual(b1["entry"]["bodyMarkdown"], "")
        self.assertFalse(b3["entry"]["locked"])
        self.assertGreater(len(b3["entry"]["bodyMarkdown"]), 50)

    # 22. Ingest Miraheze XML x search x clearance gate
    def test_22_pair_ingest_xml_then_search_and_gate(self) -> None:
        xml_doc = """<?xml version="1.0" encoding="UTF-8"?>
<mediawiki><page><title>Pairwise Ingest Relic</title><ns>0</ns><id>9201</id>
<revision><timestamp>2026-01-01T00:00:00Z</timestamp>
<contributor><username>SyntheticPairwiseHandle</username></contributor>
<text>Pairwise archive verification note under [[Locations]].</text></revision></page></mediawiki>"""
        with IsolatedServer(mode="cold") as srv:
            st, _, _ = api_json(srv.url, "/api/ingest/miraheze", method="POST", payload={"xml": xml_doc})
            self.assertEqual(st, 200)
            st_q, _, res = api_json(
                srv.url, make_query("/api/entries", q="Pairwise Ingest Relic", clearance=5)
            )
            self.assertEqual(st_q, 200)
            self.assertEqual(len(res["entries"]), 1)
            self.assertEqual(res["entries"][0]["timestamp"], "[REDACTED]")


if __name__ == "__main__":
    unittest.main()
