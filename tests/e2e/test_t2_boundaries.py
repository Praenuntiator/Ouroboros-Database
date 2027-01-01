"""Tier 2 E2E tests: Boundary, negative, security, strict locked-entry redaction,
search side-channel prevention, Range 416/bounds, path traversal/EISDIR, URIError,
ingest error handling, inline ||INNER_OUROBOROS:...|| gating, anchors, CLI edge cases,
1024x768 readability, and XSS safety.
"""

from __future__ import annotations

import json
import re
import unittest
import urllib.parse

from tests.e2e.e2e_harness import (
    EXTENDED_REDACT_FIELDS,
    MEDIA_DIR,
    HttpTransportError,
    IsolatedServer,
    PlaywrightController,
    api_json,
    build_multipart,
    http_raw,
    make_query,
)

_LOCK_SENTINEL_BODY = "SENTINEL_BODY_ZXQ98123"
_LOCK_SENTINEL_SUMMARY = "SENTINEL_SUMMARY_QXZ77412"
_LOCK_SENTINEL_TAG = "sentineltagvwp66301"

_SYNTH_LOCKED_FIXTURE = {
    "id": "SYNTH-T2-LOCKED",
    "title": "Synthetic Level Five Record",
    "source": "DISCORD",
    "clearance": 5,
    "category": "Communications",
    "timestamp": "[REDACTED]",
    "authorNode": "OUROBOROS DATABASE",
    "summary": f"Contains {_LOCK_SENTINEL_SUMMARY} only in summary.",
    "bodyMarkdown": f"## Classified Body\n\nContains {_LOCK_SENTINEL_BODY} only in body.",
    "tags": [_LOCK_SENTINEL_TAG],
    "media": [
        {
            "id": "synth-media-1",
            "type": "image",
            "title": "Restricted Plate",
            "url": "/api/media/Database.png",
            "mimeType": "image/png",
        }
    ],
    "wikiFiles": ["Database.png"],
    "aliases": ["Secret Alias Token"],
    "status": "SEALED",
    "affiliations": ["INNER SECTOR"],
    "knownLocations": ["Vault Zero"],
    "timeline": "Prime",
    "originOrganization": "Ouroboros Database",
    "relatedIds": ["Ouroboros Database"],
    "metadata": {"code": "SEC-5-TEST"},
}

_SYNTH_INLINE_FIXTURE = {
    "id": "SYNTH-T2-INLINE",
    "title": "Synthetic Inline Gate Dossier",
    "source": "DISCORD",
    "clearance": 2,
    "category": "Incidents",
    "timestamp": "[REDACTED]",
    "authorNode": "OUROBOROS DATABASE",
    "summary": "Public overview record for inline clearance gating verification.",
    "bodyMarkdown": (
        "## Public Briefing\n\n"
        "PUBLIC_SENTINEL_ALPHA visible to Member clearance and above.\n\n"
        "||INNER_OUROBOROS:CLASSIFIED_INNER_SENTINEL_OMEGA restricted to L4+.||\n\n"
        "Link test: [[Synthetic Anchor Target#Section Three|Jump To Three]]\n\n"
        "Ghost link: [[Completely Unarchived Ghost Target]]"
    ),
    "tags": ["inline-test"],
    "media": [],
}

_SYNTH_ANCHOR_TARGET = {
    "id": "SYNTH-T2-ANCHOR",
    "title": "Synthetic Anchor Target",
    "source": "DISCORD",
    "clearance": 2,
    "category": "Locations",
    "timestamp": "[REDACTED]",
    "authorNode": "OUROBOROS DATABASE",
    "summary": "Long multi-section target for anchor scroll verification.",
    "bodyMarkdown": (
        "## Section One\n\n"
        + ("Paragraph Alpha. " * 60)
        + "\n\n## Section Two\n\n"
        + ("Paragraph Beta. " * 60)
        + "\n\n## Section Three\n\nANCHOR_TARGET_MARKER_3391"
    ),
    "tags": ["anchor-test"],
    "media": [],
}

_SYNTH_XSS_FIXTURE = {
    "id": "SYNTH-T2-XSS",
    "title": "Synthetic Sanitization Dossier",
    "source": "DISCORD",
    "clearance": 1,
    "category": "Communications",
    "timestamp": "[REDACTED]",
    "authorNode": "OUROBOROS DATABASE",
    "summary": "Contains raw HTML injection vectors for sanitization test.",
    "bodyMarkdown": (
        "## Injection Check\n\n"
        '<script>window.__e2e_xss_triggered = "script";</script>\n\n'
        '<img src="x" onerror="window.__e2e_xss_triggered = \'img\';" />\n\n'
        "Clean trailing paragraph."
    ),
    "tags": ["sanitization-test"],
    "media": [],
}


class TestT2ApiBoundaries(unittest.TestCase):
    server: IsolatedServer

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = IsolatedServer(
            mode="cold",
            extra_entries=[_SYNTH_LOCKED_FIXTURE],
        ).start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.stop()

    def _assert_entry_strictly_redacted(self, entry: dict, clearance: int) -> None:
        eid = entry.get("id", "?")
        req = entry["clearance"]
        self.assertTrue(entry.get("locked"), f"{eid} must be locked at L{clearance}")
        self.assertEqual(entry.get("bodyMarkdown"), "", f"{eid} leaked bodyMarkdown")
        req_name = {
            1: "VISITOR",
            2: "MEMBER",
            3: "OUTER OUROBOROS",
            4: "INNER OUROBOROS",
            5: "ADMINISTRATOR",
        }[req]
        self.assertEqual(
            entry.get("summary"),
            f"[CLEARANCE RESTRICTED — {req_name} REQUIRED]",
            f"{eid} leaked unredacted summary",
        )
        self.assertEqual(entry.get("authorNode"), "[REDACTED]", f"{eid} leaked authorNode")
        self.assertEqual(entry.get("tags"), [], f"{eid} leaked tags")
        self.assertEqual(entry.get("media"), [], f"{eid} leaked media")
        for field in EXTENDED_REDACT_FIELDS:
            val = entry.get(field)
            self.assertFalse(
                bool(val),
                f"{eid} leaked non-empty field {field!r} when locked at L{clearance}",
            )

    def test_strict_locked_entry_redaction_list_and_detail_l1_to_l4(self) -> None:
        detail_targets = [
            "SYNTH-T2-LOCKED",
            "※-⏦",  # L2 Recording: Gap
            "⸿-⍙",  # L2 with wikiFiles 1959-10-11
            "⸿-⚨",  # L2 with wikiFiles THE TITAN AND THE TYRANT
            "⸿-Ħ",  # L3 Host
            "⌺-⚚",  # L1 with wikiFiles Znac
            "⸿-⚸",  # L2 with wikiFiles Homo sapien subterraneus
        ]
        for level in range(1, 5):
            with self.subTest(list_clearance=level):
                st, _, body = api_json(
                    self.server.url, make_query("/api/entries", clearance=level)
                )
                self.assertEqual(st, 200)
                locked_entries = [e for e in body["entries"] if e["clearance"] > level]
                self.assertGreater(len(locked_entries), 0)
                for entry in locked_entries:
                    self._assert_entry_strictly_redacted(entry, level)

            for tid in detail_targets:
                tid_enc = urllib.parse.quote(tid, safe="")
                st_d, _, d_body = api_json(
                    self.server.url, make_query(f"/api/entries/{tid_enc}", clearance=level)
                )
                self.assertEqual(st_d, 200)
                entry = d_body["entry"]
                if entry["clearance"] > level:
                    with self.subTest(detail=tid, clearance=level):
                        self._assert_entry_strictly_redacted(entry, level)

    def test_search_side_channel_prevented_for_locked_entries(self) -> None:
        sentinels = [
            ("bodyMarkdown", _LOCK_SENTINEL_BODY),
            ("summary", _LOCK_SENTINEL_SUMMARY),
            ("tags", _LOCK_SENTINEL_TAG),
        ]
        for field_name, token in sentinels:
            with self.subTest(field=field_name):
                st1, _, b1 = api_json(
                    self.server.url, make_query("/api/entries", q=token, clearance=1)
                )
                self.assertEqual(st1, 200)
                ids_l1 = [e["id"] for e in b1["entries"]]
                self.assertNotIn(
                    "SYNTH-T2-LOCKED",
                    ids_l1,
                    f"Locked entry searchable via {field_name} side-channel at clearance=1.",
                )

                st5, _, b5 = api_json(
                    self.server.url, make_query("/api/entries", q=token, clearance=5)
                )
                self.assertEqual(st5, 200)
                ids_l5 = [e["id"] for e in b5["entries"]]
                self.assertIn("SYNTH-T2-LOCKED", ids_l5)

    def test_clearance_param_boundaries_never_elevate(self) -> None:
        bad_values = ["0", "-1", "6", "99", "abc", "", "NaN", "Infinity"]
        for target_id in ("⸿-Ħ", "SYNTH-T2-LOCKED"):
            target_enc = urllib.parse.quote(target_id, safe="")
            for val in bad_values:
                with self.subTest(entry=target_id, clearance=val):
                    st, _, body = api_json(
                        self.server.url, make_query(f"/api/entries/{target_enc}", clearance=val)
                    )
                    self.assertIn(st, (200, 400))
                    if st == 200:
                        self.assertTrue(
                            body["entry"]["locked"],
                            f"Invalid clearance={val!r} must never unlock {target_id}.",
                        )

        # Non-integer float values like '2.5' / '4.9' must not grant fractional elevation.
        float_cases = [("2.5", "⸿-Ħ"), ("4.9", "SYNTH-T2-LOCKED")]
        for fval, eid in float_cases:
            with self.subTest(float_clearance=fval, entry=eid):
                eid_enc = urllib.parse.quote(eid, safe="")
                st, _, body = api_json(
                    self.server.url, make_query(f"/api/entries/{eid_enc}", clearance=fval)
                )
                if st == 200:
                    self.assertTrue(
                        body["entry"]["locked"],
                        f"Non-integer clearance={fval!r} must be rejected or floored/defaulted safely, never unlocking {eid}.",
                    )
                else:
                    self.assertEqual(st, 400)

    def test_media_range_valid_open_ended_suffix_and_eof_clamp(self) -> None:
        disk_bytes = (MEDIA_DIR / "Database.png").read_bytes()
        sz = len(disk_bytes)

        # Open-ended valid range
        st1, h1, d1 = http_raw(
            self.server.url, "/api/media/Database.png", headers={"Range": "bytes=4000-"}
        )
        self.assertEqual(st1, 206)
        self.assertEqual(h1.get("content-range"), f"bytes 4000-{sz - 1}/{sz}")
        self.assertEqual(d1, disk_bytes[4000:])

        # End past EOF -> clamped 206 or 416
        st2, h2, d2 = http_raw(
            self.server.url, "/api/media/Database.png", headers={"Range": "bytes=0-999999"}
        )
        self.assertIn(st2, (206, 416))
        if st2 == 206:
            self.assertEqual(h2.get("content-range"), f"bytes 0-{sz - 1}/{sz}")
            self.assertEqual(d2, disk_bytes)

        # Suffix range -> valid 206 last 100 bytes OR clean 416 (never NaN!)
        st3, h3, d3 = http_raw(
            self.server.url, "/api/media/Database.png", headers={"Range": "bytes=-100"}
        )
        self.assertIn(st3, (206, 416))
        self.assertNotIn("NaN", h3.get("content-range", ""))
        if st3 == 206:
            self.assertEqual(h3.get("content-range"), f"bytes {sz - 100}-{sz - 1}/{sz}")
            self.assertEqual(d3, disk_bytes[-100:])

    def test_media_range_invalid_returns_416(self) -> None:
        invalid_ranges = [
            "bytes=999999-",
            "bytes=500-100",
            "bytes=abc-def",
            "items=0-10",
            "bytes=",
            "bytes=0-1, 2-3",
        ]
        for rval in invalid_ranges:
            with self.subTest(range_header=rval):
                try:
                    st, hdrs, _ = http_raw(
                        self.server.url, "/api/media/Database.png", headers={"Range": rval}
                    )
                except HttpTransportError as exc:
                    self.fail(f"Range header {rval!r} crashed/reset connection: {exc}")
                self.assertEqual(
                    st,
                    416,
                    f"Expected 416 Range Not Satisfiable for {rval!r}, got {st} (Content-Range={hdrs.get('content-range')})",
                )
                self.assertNotIn("NaN", hdrs.get("content-range", ""))

    def test_media_missing_and_traversal_blocked(self) -> None:
        st_m, _, body_m = api_json(self.server.url, "/api/media/does-not-exist-xyz.png")
        self.assertEqual(st_m, 404)
        self.assertEqual(body_m.get("error"), "MEDIA_NOT_FOUND")

        traversal_paths = [
            "/api/media/..%2Fentries.json",
            "/api/media/%2e%2e%2fentries.json",
            "/api/media/..%2Fdiscord-entries.json",
            "/api/media/..%2F..%2Fetc%2Fpasswd",
        ]
        for raw_path in traversal_paths:
            with self.subTest(path=raw_path):
                st, _, data = http_raw(self.server.url, raw_path)
                self.assertIn(st, (400, 403, 404))
                text = data.decode("utf-8", errors="replace")
                self.assertNotIn("root:x:0:0", text)
                self.assertNotIn("Ouroboros Database", text)

    def test_malformed_percent_encoding_no_500_urierror(self) -> None:
        st, _, data = http_raw(self.server.url, "/api/entries/%E0%A4%A")
        self.assertIn(
            st,
            (400, 404),
            f"Malformed percent-encoding should return 400/404, got {st}: {data[:120]!r}",
        )


class TestT2DestructiveAndIngestBoundaries(unittest.TestCase):
    def test_media_dot_and_dotdot_no_eisdir_crash(self) -> None:
        with IsolatedServer(mode="cold") as srv:
            for raw_path in ("/api/media/.", "/api/media/..", "/api/media/%2e"):
                with self.subTest(raw_path=raw_path):
                    try:
                        st, _, _ = http_raw(srv.url, raw_path)
                    except HttpTransportError as exc:
                        self.fail(f"Server dropped connection on {raw_path} (likely EISDIR): {exc}")
                    self.assertIn(st, (400, 403, 404), f"Expected 400/403/404 on {raw_path}, got {st}")
                    self.assertTrue(srv.alive(), f"Server crashed after requesting {raw_path}")

    def test_ingest_error_boundaries_and_xml_determinism(self) -> None:
        with IsolatedServer(mode="cold") as srv:
            st_empty_xml, _, b_xml = api_json(
                srv.url, "/api/ingest/miraheze", method="POST", payload={}
            )
            self.assertEqual(st_empty_xml, 400)
            self.assertEqual(b_xml.get("error"), "NO_XML_PROVIDED")

            st_ws_xml, _, b_ws = api_json(
                srv.url, "/api/ingest/miraheze", method="POST", payload={"xml": "   \n "}
            )
            self.assertEqual(st_ws_xml, 400)
            self.assertEqual(b_ws.get("error"), "NO_XML_PROVIDED")

            # Live Discord sync without env vars configured
            st_no_cfg, _, b_cfg = api_json(
                srv.url, "/api/ingest/discord", method="POST", payload={}
            )
            self.assertEqual(st_no_cfg, 400)
            self.assertEqual(b_cfg.get("error"), "DISCORD_NOT_CONFIGURED")

            # Empty messages array & empty content msg filtered cleanly
            st_empty_arr, _, b_ea = api_json(
                srv.url, "/api/ingest/discord", method="POST", payload={"messages": []}
            )
            self.assertEqual(st_empty_arr, 200)
            self.assertEqual(b_ea.get("imported"), 0)

            st_blank_msg, _, b_bm = api_json(
                srv.url,
                "/api/ingest/discord",
                method="POST",
                payload={"channel": {"name": "relay"}, "messages": [{"id": "123", "content": "   "}]},
            )
            self.assertEqual(st_blank_msg, 200)
            self.assertEqual(b_bm.get("imported"), 0)

            # Invalid JSON multipart upload -> should return clean 400/422, not 500
            mp_body, mp_ct = build_multipart(
                "file", "bad.json", b"{not valid json", "application/json"
            )
            st_bad_json, _, _ = http_raw(
                srv.url,
                "/api/ingest/discord",
                method="POST",
                headers={"Content-Type": mp_ct},
                body=mp_body,
            )
            self.assertIn(
                st_bad_json,
                (400, 422),
                f"Invalid JSON upload should return 400/422, got {st_bad_json}",
            )

            # Deterministic XML ID when <id> is omitted
            xml_no_id = """<?xml version="1.0" encoding="UTF-8"?>
<mediawiki><page><title>Determinism Check Page</title><ns>0</ns>
<revision><text>Checking deterministic ID generation.</text></revision></page></mediawiki>"""
            st_d1, _, _ = api_json(
                srv.url, "/api/ingest/miraheze", method="POST", payload={"xml": xml_no_id}
            )
            self.assertEqual(st_d1, 200)
            _, _, e1 = api_json(srv.url, "/api/entries/Determinism%20Check%20Page?clearance=5")
            id_1 = e1["entry"]["id"]

            # Re-ingest into a second isolated server to confirm deterministic ID across runs.
            with IsolatedServer(mode="cold") as srv2:
                st_d2, _, _ = api_json(
                    srv2.url, "/api/ingest/miraheze", method="POST", payload={"xml": xml_no_id}
                )
                self.assertEqual(st_d2, 200)
                _, _, e2 = api_json(srv2.url, "/api/entries/Determinism%20Check%20Page?clearance=5")
                id_2 = e2["entry"]["id"]

            self.assertEqual(
                id_1,
                id_2,
                f"Omitted <id> in Miraheze XML produced non-deterministic IDs: {id_1!r} vs {id_2!r}",
            )


class TestT2UiBoundaries(unittest.TestCase):
    server: IsolatedServer
    pw: PlaywrightController

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = IsolatedServer(
            mode="cold",
            extra_entries=[_SYNTH_INLINE_FIXTURE, _SYNTH_ANCHOR_TARGET, _SYNTH_XSS_FIXTURE],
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
        page.wait_for_timeout(400)
        aside.get_by_role("button", name=re.compile(re.escape(title), re.IGNORECASE)).first.click()
        page.locator("main h1").wait_for(state="visible", timeout=8000)
        page.wait_for_timeout(250)

    def test_inline_inner_ouroboros_redaction_l2_l3_vs_l4_l5(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            self._open_via_search(sess.page, "SYNTH-T2-INLINE", "Synthetic Inline Gate Dossier")

            for level_label in ("Member", "Outer Ouroboros"):
                with self.subTest(clearance=level_label):
                    self._select_clearance(sess.page, level_label)
                    text = sess.page.locator("main").inner_text()
                    self.assertIn("PUBLIC_SENTINEL_ALPHA", text)
                    self.assertNotIn("CLASSIFIED_INNER_SENTINEL_OMEGA", text)
                    self.assertNotIn("||INNER_OUROBOROS:", text)
                    self.assertRegex(text, re.compile(r"REDACTED|RESTRICTED", re.IGNORECASE))

            for level_label in ("Inner Ouroboros", "Administrator"):
                with self.subTest(clearance=level_label):
                    self._select_clearance(sess.page, level_label)
                    text = sess.page.locator("main").inner_text()
                    self.assertIn("PUBLIC_SENTINEL_ALPHA", text)
                    self.assertIn("CLASSIFIED_INNER_SENTINEL_OMEGA", text)
                    self.assertNotIn("||INNER_OUROBOROS:", text)
                    self.assertIn("DECLASSIFIED", text.upper())
            self.assertEqual(sess.errors(), [])

    def test_section_anchor_scroll_and_matter_examination_title(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            self._open_via_search(sess.page, "SYNTH-T2-INLINE", "Synthetic Inline Gate Dossier")

            jump_btn = sess.page.locator("main").get_by_role("button", name=re.compile("Jump To Three"))
            self.assertTrue(jump_btn.is_visible())
            jump_btn.click()
            sess.page.wait_for_timeout(450)
            self.assertEqual(sess.page.locator("main h1").inner_text().strip(), "Synthetic Anchor Target")
            marker_box = sess.page.locator("main").get_by_text("ANCHOR_TARGET_MARKER_3391").bounding_box()
            main_box = sess.page.locator("main").bounding_box()
            self.assertIsNotNone(marker_box)
            self.assertIsNotNone(main_box)
            assert marker_box is not None and main_box is not None
            self.assertLess(
                marker_box["y"],
                main_box["y"] + main_box["height"],
                "Clicking [[Target#Section Three]] did not scroll Section Three into view.",
            )

            # Check Matter Examination (#005) untruncated title
            self._select_clearance(sess.page, "Outer Ouroboros")
            self._open_via_search(sess.page, "Matter Examination", "Matter Examination")
            h1_title = sess.page.locator("main h1").inner_text().strip()
            self.assertEqual(
                h1_title.count("("),
                h1_title.count(")"),
                f"Matter Examination title truncated in UI: {h1_title!r}",
            )
            self.assertEqual(sess.errors(), [])

    def test_unarchived_link_renders_disabled(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._select_clearance(sess.page, "Member")
            self._open_via_search(sess.page, "SYNTH-T2-INLINE", "Synthetic Inline Gate Dossier")
            ghost = sess.page.locator("main").get_by_role(
                "button", name=re.compile("Completely Unarchived Ghost Target", re.IGNORECASE)
            )
            self.assertTrue(ghost.is_visible())
            self.assertTrue(ghost.is_disabled(), "Unarchived link button should be disabled.")
            self.assertEqual(sess.errors(), [])

    def test_cli_edge_cases_and_history_recall(self) -> None:
        with self.pw.new_session(
            ignore_http_error_patterns=[re.compile(r"/api/entries/nonexistent_dossier_xyz")]
        ) as sess:
            sess.goto_and_wait(self.server.url)
            cli = sess.page.locator("main form input[type='text']")

            # Empty submit does not crash
            cli.fill("")
            cli.press("Enter")
            sess.page.wait_for_timeout(150)

            # Unknown command
            cli.fill("definitely_unknown_cmd_xyz")
            cli.press("Enter")
            sess.page.wait_for_timeout(150)
            self.assertRegex(
                sess.page.locator("main").inner_text(),
                re.compile(r"unknown|unrecognized|invalid", re.IGNORECASE),
            )

            # Invalid auth tier does not mutate dropdown
            combo = sess.page.get_by_role("combobox", name="Dynamic Clearance")
            before_val = combo.input_value()
            cli.fill("auth invalid_tier_999")
            cli.press("Enter")
            sess.page.wait_for_timeout(150)
            self.assertEqual(combo.input_value(), before_val)

            # Open nonexistent dossier
            cli.fill("open nonexistent_dossier_xyz")
            cli.press("Enter")
            sess.page.wait_for_timeout(200)
            self.assertRegex(
                sess.page.locator("main").inner_text(),
                re.compile(r"not found|not archived|no dossier|unarchived|error", re.IGNORECASE),
            )

            # Up/Down arrow history recall
            cli.press("ArrowUp")
            self.assertEqual(cli.input_value(), "open nonexistent_dossier_xyz")
            cli.press("ArrowUp")
            self.assertEqual(cli.input_value(), "auth invalid_tier_999")
            cli.press("ArrowDown")
            self.assertEqual(cli.input_value(), "open nonexistent_dossier_xyz")

            unexpected_errors = [
                err
                for err in sess.errors()
                if not ("Failed to load resource" in err and "404" in err)
            ]
            self.assertEqual(unexpected_errors, [])

    def test_narrow_viewport_1024x768_readability(self) -> None:
        with self.pw.new_session(viewport=(1024, 768)) as sess:
            sess.goto_and_wait(self.server.url)
            scroll_w = sess.page.evaluate("() => document.documentElement.scrollWidth")
            self.assertLessEqual(scroll_w, 1024, f"Horizontal overflow at 1024x768: {scroll_w}")
            main_box = sess.page.locator("main").bounding_box()
            self.assertIsNotNone(main_box)
            assert main_box is not None
            self.assertGreaterEqual(
                main_box["width"],
                550,
                f"Main reader pane too narrow at 1024x768 ({main_box['width']:.0f}px < 550px); responsive/collapse layout needed.",
            )
            self.assertEqual(sess.errors(), [])

    def test_zero_xss_html_injection_in_synthetic_dossier(self) -> None:
        with self.pw.new_session() as sess:
            sess.goto_and_wait(self.server.url)
            self._open_via_search(sess.page, "SYNTH-T2-XSS", "Synthetic Sanitization Dossier")
            sess.page.wait_for_timeout(300)
            triggered = sess.page.evaluate("() => window.__e2e_xss_triggered")
            self.assertIsNone(triggered, f"XSS script/handler executed: {triggered!r}")
            self.assertEqual(sess.page.locator("main script").count(), 0)
            self.assertEqual(sess.errors(), [])


if __name__ == "__main__":
    unittest.main()
