"""Tier 4 E2E tests: 12 realistic multi-feature end-user workflow scenarios,
including simultaneous real synthetic WebM video + WAV audio + Dossier Reader + CLI HUD.
"""

from __future__ import annotations

import re
import shutil
import tempfile
import unittest
import urllib.parse
from pathlib import Path

from tests.e2e.e2e_harness import (
    OUROBOROS_CATEGORIES,
    IsolatedServer,
    PlaywrightController,
    analyze_graph,
    api_json,
    extract_wiki_links,
    format_leaks,
    generate_minimal_wav,
    generate_minimal_webm,
    http_raw,
    is_in_universe_author_node,
    make_query,
    scan_entry_leaks,
)


class TestT4Workflows(unittest.TestCase):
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
        page.get_by_role("combobox", name="Dynamic Clearance").select_option(label=label)
        page.wait_for_timeout(250)

    def _open_via_search(self, page, query: str, title: str) -> None:
        aside = page.locator("aside").first
        aside.get_by_role("textbox").fill(query)
        page.wait_for_timeout(450)
        btn = aside.locator("button").filter(has_text=title).first
        if btn.count() == 0:
            buttons = aside.locator("button")
            t_low = title.strip().lower()
            for idx in range(buttons.count()):
                if t_low in buttons.nth(idx).inner_text().lower():
                    btn = buttons.nth(idx)
                    break
        self.assertGreater(btn.count(), 0, f"Search for {query!r} did not return dossier {title!r}.")
        btn.click()
        page.locator("main h1").wait_for(state="visible", timeout=8000)
        page.wait_for_timeout(250)

    # Workflow 1: Govt analyst full research journey
    def test_wf01_govt_analyst_full_research_journey(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "OFFLINE")

            # Browse Entities hub
            sess.page.locator("main").get_by_role("button", name=re.compile(r"^Entities\b", re.I)).first.click()
            sess.page.wait_for_timeout(250)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Entities")

            # Return to OFFLINE -> Factions hub
            sess.page.locator("main").get_by_role("button", name="OFFLINE").first.click()
            sess.page.wait_for_timeout(200)
            sess.page.locator("main").get_by_role("button", name=re.compile(r"^Factions\b", re.I)).first.click()
            sess.page.wait_for_timeout(250)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Factions")

            # Elevate clearance via CLI
            cli = sess.page.locator("main form input[type='text']")
            cli.fill("auth Inner Ouroboros")
            cli.press("Enter")
            sess.page.wait_for_timeout(200)
            self.assertEqual(
                sess.page.get_by_role("combobox", name="Dynamic Clearance").input_value(), "4"
            )

            # Open Znac, verify TOC + Backlinks + Lightbox + Hash reload
            self._open_via_search(sess.page, "Znac", "Znac")
            self.assertGreater(sess.page.locator("main nav").count(), 0, "Expected TOC <nav>.")
            self.assertRegex(sess.page.locator("main").inner_text(), re.compile(r"REFERENCED BY", re.I))
            sess.page.locator("main figure img, main img").first.click()
            sess.page.wait_for_timeout(200)
            self.assertTrue(sess.page.get_by_role("dialog").is_visible(), "Expected lightbox dialog.")
            sess.page.keyboard.press("Escape")
            sess.page.wait_for_timeout(200)

            cur_hash = sess.page.evaluate("() => window.location.hash")
            self.assertNotEqual(cur_hash, "", "Expected URL hash to reflect active dossier.")
            sess.page.reload(wait_until="networkidle")
            sess.page.locator("main h1").wait_for(state="visible", timeout=8000)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Znac")
            self.assertEqual(sess.errors(), [])

    # Workflow 2: Full OFFLINE graph walk L1 -> L5
    def test_wf02_full_offline_graph_walk_l1_to_l5(self) -> None:
        st, _, offline = api_json(self.server.url, "/api/entries/OFFLINE?clearance=1")
        self.assertEqual(st, 200)
        cat_links = extract_wiki_links(offline["entry"]["bodyMarkdown"])
        targets = {lk["target"] for lk in cat_links}
        for cat in OUROBOROS_CATEGORIES:
            self.assertIn(cat, targets)

        visited: set[str] = set()
        queue = list(OUROBOROS_CATEGORIES)
        while queue:
            target = queue.pop(0)
            key = target.replace("_", " ").strip().lower()
            if key in visited:
                continue
            visited.add(key)
            if key.startswith("user:"):
                self.fail("Graph walk encountered a forbidden User: link target.")
            enc = urllib.parse.quote(target, safe="")
            s_code, _, res = api_json(self.server.url, f"/api/entries/{enc}?clearance=5")
            self.assertEqual(s_code, 200, f"Unresolved link target during OFFLINE walk: {target!r}")
            entry = res["entry"]
            self.assertEqual(entry["timestamp"], "[REDACTED]")
            for sub in extract_wiki_links(entry.get("bodyMarkdown") or ""):
                skey = sub["target"].replace("_", " ").strip().lower()
                if skey not in visited and len(visited) < 200:
                    queue.append(sub["target"])

    # Workflow 3: Ingest XML + Discord JSON -> search -> restart persistence -> hygiene
    def test_wf03_ingest_and_restart_persistence_hygiene(self) -> None:
        srv1 = IsolatedServer(mode="cold", keep_temp=True).start()
        tmp_dir = srv1.data_dir
        assert tmp_dir is not None
        try:
            xml_doc = """<?xml version="1.0" encoding="UTF-8"?>
<mediawiki><page><title>Workflow Four XML Dossier</title><ns>0</ns><id>9401</id>
<revision><timestamp>2026-01-01T00:00:00Z</timestamp>
<contributor><username>SyntheticWfPerson</username></contributor>
<text>Surveyed relay notes cross-referenced with [[Communications]].</text></revision></page></mediawiki>"""
            discord_payload = {
                "channel": {"name": "ops-relay"},
                "messages": [
                    {
                        "id": "9944556677",
                        "content": "Workflow Four relay transmission logged cleanly.",
                        "author": {"username": "SyntheticWfSender"},
                    }
                ],
            }
            s1, _, _ = api_json(srv1.url, "/api/ingest/miraheze", method="POST", payload={"xml": xml_doc})
            s2, _, _ = api_json(srv1.url, "/api/ingest/discord", method="POST", payload=discord_payload)
            self.assertEqual(s1, 200)
            self.assertEqual(s2, 200)
            srv1.stop()

            with IsolatedServer(data_dir=tmp_dir) as srv2:
                _, _, x_res = api_json(srv2.url, "/api/entries/Workflow%20Four%20XML%20Dossier?clearance=5")
                _, _, d_res = api_json(
                    srv2.url, make_query("/api/entries", q="Workflow Four relay transmission", clearance=5)
                )
                self.assertEqual(x_res["entry"]["timestamp"], "[REDACTED]")
                self.assertTrue(is_in_universe_author_node(x_res["entry"]["authorNode"]))
                self.assertEqual(len(d_res["entries"]), 1)
                self.assertEqual(d_res["entries"][0]["timestamp"], "[REDACTED]")
                self.assertTrue(is_in_universe_author_node(d_res["entries"][0]["authorNode"]))
        finally:
            srv1.stop()
            shutil.rmtree(tmp_dir, ignore_errors=True)

    # Workflow 4: Simultaneous real synthetic WebM video + WAV audio + Dossier + CLI HUD
    def test_wf04_simultaneous_video_audio_dossier_cli_hud(self) -> None:
        media_tmp = Path(tempfile.mkdtemp(prefix="ouroboros-e2e-media-"))
        try:
            webm_path = generate_minimal_webm(media_tmp / "synth_carrier.webm", duration_sec=1.5)
            wav_path = generate_minimal_wav(media_tmp / "synth_signal.wav", duration_sec=1.5)
            self.assertGreater(webm_path.stat().st_size, 0)
            self.assertGreater(wav_path.stat().st_size, 0)

            carrier_entry = {
                "id": "SYNTH-AV-CARRIER",
                "title": "Synthetic Simultaneous Carrier",
                "source": "DISCORD",
                "clearance": 1,
                "category": "Communications",
                "timestamp": "[REDACTED]",
                "authorNode": "OUROBOROS DATABASE",
                "summary": "Carries real synthetic WebM optical + WAV audio feeds.",
                "bodyMarkdown": "## Simultaneous HUD Verification\n\nCARRIER_TEXT_ACTIVE_8821",
                "tags": ["carrier"],
                "media": [
                    {
                        "id": "av-vid-1",
                        "type": "video",
                        "title": "Optical Carrier Feed",
                        "url": "/api/media/synth_carrier.webm",
                        "mimeType": "video/webm",
                        "durationSec": 1.5,
                    },
                    {
                        "id": "av-aud-1",
                        "type": "audio",
                        "title": "Signal Audio Feed",
                        "url": "/api/media/synth_signal.wav",
                        "mimeType": "audio/wav",
                        "durationSec": 1.5,
                    },
                ],
            }

            with IsolatedServer(
                mode="cold", extra_entries=[carrier_entry], extra_media_dir=media_tmp
            ) as srv:
                # Verify real HTTP 206 range streaming on both synthetic carriers.
                sv, hv, _ = http_raw(
                    srv.url, "/api/media/synth_carrier.webm", headers={"Range": "bytes=0-127"}
                )
                sa, ha, _ = http_raw(
                    srv.url, "/api/media/synth_signal.wav", headers={"Range": "bytes=0-127"}
                )
                self.assertEqual(sv, 206)
                self.assertIn("video/webm", hv.get("content-type", ""))
                self.assertEqual(sa, 206)
                self.assertIn("audio/wav", ha.get("content-type", ""))

                with self.pw.new_session(viewport=(1440, 900)) as sess:
                    sess.goto_and_wait(srv.url)
                    self._open_via_search(sess.page, "SYNTH-AV-CARRIER", "Synthetic Simultaneous Carrier")
                    sess.page.wait_for_timeout(450)

                    # Simultaneous text readable
                    self.assertIn("CARRIER_TEXT_ACTIVE_8821", sess.page.locator("main").inner_text())

                    # Mount optical video and audio carrier feeds explicitly via CLI (by dossier ID).
                    cli = sess.page.locator("main form input[type='text']")
                    cli.fill("play video SYNTH-AV-CARRIER")
                    cli.press("Enter")
                    sess.page.wait_for_timeout(450)
                    cli.fill("play audio SYNTH-AV-CARRIER")
                    cli.press("Enter")
                    sess.page.wait_for_timeout(450)

                    # Optical video mounted & streaming
                    video_el = sess.page.locator("aside").nth(1).locator("video")
                    self.assertGreater(video_el.count(), 0, "Expected <video> mounted in VideoViewport.")
                    video_src = video_el.first.get_attribute("src") or ""
                    self.assertIn("synth_carrier.webm", video_src)

                    # Audio mounted concurrently
                    audio_el = sess.page.locator("footer audio")
                    self.assertEqual(audio_el.count(), 1)
                    audio_src = audio_el.get_attribute("src") or ""
                    self.assertIn("synth_signal.wav", audio_src)

                    # CLI still interactive concurrently
                    cli.fill("search Znac")
                    cli.press("Enter")
                    sess.page.wait_for_timeout(350)
                    self.assertRegex(sess.page.locator("main").inner_text(), r"FOUND\s+\d+\s+ENTRIES|OBDT-WIKI-029")

                    # Check enhanced media controls present
                    video_aside = sess.page.locator("aside").nth(1)
                    self.assertGreater(
                        video_aside.locator(
                            "button[aria-label*='fullscreen' i], button[title*='fullscreen' i]"
                        ).count(),
                        0,
                    )
                    footer = sess.page.locator("footer")
                    self.assertGreater(
                        footer.locator("button[aria-label*='mute' i], button[title*='mute' i]").count(),
                        0,
                    )
                    self.assertGreater(
                        footer.locator("button[aria-label*='queue' i], button[title*='queue' i]").count(),
                        0,
                    )
                    self.assertEqual(sess.errors(), [])
        finally:
            shutil.rmtree(media_tmp, ignore_errors=True)

    # Workflow 5: Znac full media/table/heading/caption/lightbox review
    def test_wf05_znac_full_review_media_tables_lightbox(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            self._open_via_search(sess.page, "Znac", "Znac")
            main = sess.page.locator("main")
            text = main.inner_text()
            self.assertFalse("#####" in text, "Raw ##### heading syntax rendered literally in Znac.")
            self.assertGreater(main.locator("table").count(), 0)
            self.assertGreater(main.locator("figure figcaption").count(), 0)
            imgs = main.locator("img")
            self.assertGreater(imgs.count(), 0)
            for idx in range(imgs.count()):
                ok = imgs.nth(idx).evaluate("el => el.complete && el.naturalWidth > 0")
                self.assertTrue(ok, f"Znac image #{idx} failed to load.")
            main.locator("figure img, img").first.click()
            sess.page.wait_for_timeout(200)
            self.assertTrue(sess.page.get_by_role("dialog").is_visible())
            sess.page.keyboard.press("Escape")
            self.assertEqual(sess.errors(), [])

    # Workflow 6: Systems -> Timeline Alpha, Daeya -> Oath
    def test_wf06_systems_timeline_alpha_daeya_to_oath(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            sess.page.locator("main").get_by_role("button", name=re.compile(r"^Systems\b", re.I)).first.click()
            sess.page.wait_for_timeout(250)
            sess.page.locator("main").get_by_role("button", name=re.compile(r"Timeline Alpha,\s*Daeya", re.I)).first.click()
            sess.page.wait_for_timeout(250)
            self.assertIn("Timeline Alpha, Daeya", sess.page.locator("main h1").inner_text())

            back_btn = sess.page.locator("main").get_by_role("button", name=re.compile(r"^back\b|Systems", re.I))
            self.assertGreater(back_btn.count(), 0, "Expected Back/Systems navigation control from Timeline Alpha, Daeya.")
            back_btn.first.click()
            sess.page.wait_for_timeout(250)
            oath_btn = sess.page.locator("main").get_by_role("button", name=re.compile(r"^Oath\b", re.I))
            self.assertGreater(oath_btn.count(), 0, "Expected Oath link on Systems hub.")
            self.assertFalse(oath_btn.first.is_disabled(), "Oath link on Systems hub must be resolved.")
            oath_btn.first.click()
            sess.page.wait_for_timeout(250)
            self.assertIn("Oath", sess.page.locator("main h1").inner_text())
            self.assertEqual(sess.errors(), [])

    # Workflow 7: Entities OBDT-ENT-017 split cross-navigation
    def test_wf07_entities_split_dossiers_navigation(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Administrator")
            for char_name in ("Ethel", "Lie MuZhi", "Sophas", "Sichuan"):
                with self.subTest(character=char_name):
                    self._open_via_search(sess.page, char_name, char_name)
                    self.assertGreaterEqual(len(sess.page.locator("main").inner_text()), 300)
            self.assertEqual(sess.errors(), [])

    # Workflow 8: Factions DOMINION OF PINZHAO, Eden Point, AMP
    def test_wf08_factions_pinzhao_eden_point_amp(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Administrator")
            for faction in ("DOMINION OF PINZHAO", "Eden Point", "AMP"):
                with self.subTest(faction=faction):
                    self._open_via_search(sess.page, faction, faction)
                    body_len = len(sess.page.locator("main").inner_text())
                    self.assertGreaterEqual(body_len, 600, f"{faction} rendered too short ({body_len} chars).")
            self.assertEqual(sess.errors(), [])

    # Workflow 9: Locations exploration (Heredia, Stecht Sekair)
    def test_wf09_locations_heredia_and_stecht_sekair(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Administrator")
            sess.page.locator("aside").first.get_by_role("button", name="Locations", exact=True).click()
            sess.page.wait_for_timeout(300)
            for loc in ("Heredia", "Stecht Sekair"):
                with self.subTest(location=loc):
                    self._open_via_search(sess.page, loc, loc)
                    self.assertGreaterEqual(len(sess.page.locator("main").inner_text()), 300)
            self.assertEqual(sess.errors(), [])

    # Workflow 10: Locked denial -> CLI elevation -> declassified read -> demotion re-lock
    def test_wf10_locked_denial_cli_elevation_and_relock(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Visitor")
            self._open_via_search(sess.page, "Recording: Gap", "Recording: Gap")
            self.assertIn("ACCESS DENIED", sess.page.locator("main").inner_text())

            cli = sess.page.locator("main form input[type='text']")
            cli.fill("auth Administrator")
            cli.press("Enter")
            sess.page.wait_for_timeout(250)
            self.assertEqual(
                sess.page.get_by_role("combobox", name="Dynamic Clearance").input_value(), "5"
            )
            self.assertNotIn("ACCESS DENIED", sess.page.locator("main").inner_text())

            cli.fill("auth Visitor")
            cli.press("Enter")
            sess.page.wait_for_timeout(250)
            self.assertEqual(
                sess.page.get_by_role("combobox", name="Dynamic Clearance").input_value(), "1"
            )
            self.assertIn("ACCESS DENIED", sess.page.locator("main").inner_text())
            self.assertEqual(sess.errors(), [])

    # Workflow 11: Visitor zero-leak full-archive audit
    def test_wf11_visitor_zero_leak_full_archive_audit(self) -> None:
        st, _, body = api_json(self.server.url, make_query("/api/entries", clearance=1))
        self.assertEqual(st, 200)
        leaks = []
        for entry in body["entries"]:
            if entry["clearance"] > 1:
                self.assertTrue(entry.get("locked"))
                self.assertEqual(entry.get("bodyMarkdown"), "")
                self.assertEqual(entry.get("tags"), [])
                self.assertEqual(entry.get("authorNode"), "[REDACTED]")
                self.assertEqual(entry.get("media"), [])
                self.assertFalse(bool(entry.get("wikiFiles")))
            else:
                leaks.extend(scan_entry_leaks(entry))
        self.assertEqual(leaks, [], "Visitor archive leaks (redacted):\n" + format_leaks(leaks))

        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Visitor")
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "OFFLINE")
            self.assertNotRegex(
                sess.page.locator("aside").first.inner_text(), r"\b(MIRAHEZE|DISCORD|LOCAL)\b"
            )
            self.assertEqual(sess.errors(), [])

    # Workflow 12: Administrator archive completeness & metadata header card audit
    def test_wf12_administrator_completeness_and_metadata_audit(self) -> None:
        _, _, st_body = api_json(self.server.url, "/api/system/status")
        _, _, e_body = api_json(self.server.url, make_query("/api/entries", clearance=5))
        entries = e_body["entries"]
        aliases = st_body.get("aliases") or {}
        graph = analyze_graph(entries, aliases)
        self.assertEqual(len(graph["broken_links"]), 0, f"Broken links: {len(graph['broken_links'])}")
        self.assertEqual(len(graph["orphans"]), 0, f"Orphans: {len(graph['orphans'])}")

        leaks = []
        for e in entries:
            leaks.extend(scan_entry_leaks(e))
        self.assertEqual(leaks, [], format_leaks(leaks))

        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            header_text = sess.page.locator("header").inner_text()
            self.assertIn(f"{st_body['totalEntries']} FILES", header_text)
            self._select_clearance(sess.page, "Administrator")
            self._open_via_search(sess.page, "Znac", "Znac")
            main_text = sess.page.locator("main").inner_text()
            self.assertRegex(
                main_text,
                re.compile(r"(CLASSIFICATION|STATUS|AFFILIATION|ORIGIN)", re.I),
                "Expected structured Dossier Metadata Header Card fields for Administrator view.",
            )
            self.assertEqual(sess.errors(), [])


if __name__ == "__main__":
    unittest.main()
