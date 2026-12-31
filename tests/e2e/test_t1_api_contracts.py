"""Tier 1 E2E tests: Core REST API contracts, clearance matrix, media 200/206,
extended govt-DB schema, backlinks/sections, and isolated ingest endpoints.
"""

from __future__ import annotations

import hashlib
import json
import unittest
import urllib.parse
from pathlib import Path

from tests.e2e.e2e_harness import (
    CLEARANCE_NAMES,
    DATA_DIR,
    MEDIA_DIR,
    META_TAGS_FORBIDDEN,
    OUROBOROS_CATEGORIES,
    IsolatedServer,
    api_json,
    build_multipart,
    http_raw,
    is_in_universe_author_node,
    make_query,
)


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


class TestT1ApiContracts(unittest.TestCase):
    server: IsolatedServer

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = IsolatedServer(mode="cold").start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.stop()

    def test_system_status_contract(self) -> None:
        status, headers, body = api_json(self.server.url, "/api/system/status")
        self.assertEqual(status, 200)
        self.assertIn("application/json", headers.get("content-type", ""))
        self.assertIsInstance(body, dict)
        self.assertIn("totalEntries", body)
        self.assertIn("bySource", body)
        self.assertIn("discordConfigured", body)
        self.assertIn("lastSyncAt", body)

        by_source = body["bySource"]
        self.assertEqual(set(by_source.keys()), {"MIRAHEZE", "DISCORD", "LOCAL"})
        self.assertEqual(body["totalEntries"], sum(by_source.values()))
        self.assertGreaterEqual(body["totalEntries"], 75)
        self.assertFalse(
            body["discordConfigured"],
            "Isolated harness strips Discord env vars; discordConfigured must be false.",
        )

    def test_system_status_exposes_aliases(self) -> None:
        status, _, body = api_json(self.server.url, "/api/system/status")
        self.assertEqual(status, 200)
        self.assertIn("aliases", body, "Expected server-sourced aliases map in /api/system/status")
        aliases = body["aliases"]
        self.assertIsInstance(aliases, dict)
        lowered = {str(k).lower(): str(v) for k, v in aliases.items()}
        self.assertIn("#005 testlog 1", lowered)
        self.assertIn("matter examination (#005)", lowered)

    def test_entries_exact_eight_categories(self) -> None:
        status, _, body = api_json(self.server.url, make_query("/api/entries", clearance=5))
        self.assertEqual(status, 200)
        entries = body["entries"]
        self.assertIsInstance(entries, list)
        self.assertGreaterEqual(len(entries), 75)

        seen_categories = {e["category"] for e in entries}
        invalid = seen_categories - set(OUROBOROS_CATEGORIES)
        missing = set(OUROBOROS_CATEGORIES) - seen_categories
        self.assertEqual(invalid, set(), f"Invalid categories found: {sorted(invalid)}")
        self.assertEqual(missing, set(), f"Expected all 9 categories populated; missing: {sorted(missing)}")

    def test_offline_front_page_and_excluded_from_incidents(self) -> None:
        status, _, body = api_json(self.server.url, "/api/entries/OFFLINE?clearance=1")
        self.assertEqual(status, 200)
        entry = body["entry"]
        self.assertEqual(entry["id"], "Ouroboros Database")
        self.assertEqual(entry["title"], "OFFLINE")
        self.assertEqual(entry["timestamp"], "[REDACTED]")
        self.assertFalse(entry.get("locked", False))
        for cat in OUROBOROS_CATEGORIES:
            self.assertIn(f"[[{cat}]]", entry["bodyMarkdown"])

        inc_status, _, inc_body = api_json(
            self.server.url, make_query("/api/entries", category="Incidents", clearance=5)
        )
        self.assertEqual(inc_status, 200)
        inc_ids = [e["id"] for e in inc_body["entries"]]
        self.assertNotIn(
            "Ouroboros Database",
            inc_ids,
            "OFFLINE front page (id='Ouroboros Database') must be excluded from category=Incidents.",
        )

    def test_excluded_test_pages_and_orb_wiki_003_absent(self) -> None:
        status, _, body = api_json(self.server.url, make_query("/api/entries", clearance=5))
        self.assertEqual(status, 200)
        for e in body["entries"]:
            title_low = e["title"].strip().lower()
            self.assertNotIn(e["id"], ("ORB-WIKI-003", "OBDT-WIKI-003"))
            self.assertNotIn(title_low, {"test article", "uncategorized"})
            self.assertNotIn("telemetry feed", title_low)

    def test_all_timestamps_redacted(self) -> None:
        status, _, body = api_json(self.server.url, make_query("/api/entries", clearance=5))
        self.assertEqual(status, 200)
        non_redacted = [e["id"] for e in body["entries"] if e.get("timestamp") != "[REDACTED]"]
        self.assertEqual(non_redacted, [], f"Non-redacted timestamps on entries: {non_redacted}")

    def test_entry_lookup_by_id_title_underscore_and_anchor(self) -> None:
        gap_enc = urllib.parse.quote("※-⏦", safe="")
        lookups = [
            (gap_enc, "※-⏦"),
            ("Recording:%20Gap", "※-⏦"),
            ("Recording:_Gap", "※-⏦"),
            ("Recording:%20Gap%23%CE%A9A", "※-⏦"),
        ]
        for raw_id, expected_id in lookups:
            with self.subTest(lookup=raw_id):
                status, _, body = api_json(
                    self.server.url, f"/api/entries/{raw_id}?clearance=5"
                )
                self.assertEqual(status, 200)
                self.assertEqual(body["entry"]["id"], expected_id)

        miss_status, _, miss_body = api_json(
            self.server.url, "/api/entries/NONEXISTENT_DOSSIER_XYZ?clearance=5"
        )
        self.assertEqual(miss_status, 404)
        self.assertEqual(miss_body.get("error"), "DOSSIER_NOT_FOUND")

    def test_entry_lookup_aliases_and_matter_examination_title(self) -> None:
        alias_cases = [
            ("%23005%20TESTLOG%201", "⸿-⌹"),
            ("%235%20testlog%201", "⸿-⌹"),
            ("matter%20examination%20(%23005)", "⸿-⌸"),
        ]
        for raw_id, expected_id in alias_cases:
            with self.subTest(alias=raw_id):
                status, _, body = api_json(
                    self.server.url, f"/api/entries/{raw_id}?clearance=5"
                )
                self.assertEqual(status, 200)
                self.assertEqual(body["entry"]["id"], expected_id)

        me_enc = urllib.parse.quote("⸿-⌸", safe="")
        status, _, body = api_json(self.server.url, f"/api/entries/{me_enc}?clearance=5")
        self.assertEqual(status, 200)
        title = body["entry"]["title"]
        self.assertEqual(
            title.count("("),
            title.count(")"),
            f"⸿-⌸ title appears truncated with unbalanced parentheses: {title!r}",
        )

    def test_clearance_matrix_monotonic_l1_to_l5(self) -> None:
        unlocked_counts: list[int] = []
        for level in range(1, 6):
            with self.subTest(clearance=level):
                status, _, body = api_json(
                    self.server.url, make_query("/api/entries", clearance=level)
                )
                self.assertEqual(status, 200)
                entries = body["entries"]
                for entry in entries:
                    expected_locked = entry["clearance"] > level
                    self.assertEqual(
                        bool(entry.get("locked", False)),
                        expected_locked,
                        f"{entry['id']} (L{entry['clearance']}) lock mismatch at clearance={level}",
                    )
                unlocked_counts.append(sum(1 for e in entries if not e.get("locked", False)))

        self.assertEqual(unlocked_counts, sorted(unlocked_counts))
        self.assertLess(unlocked_counts[0], unlocked_counts[-1])

        gap_enc = urllib.parse.quote("※-⏦", safe="")
        st1, _, rec1 = api_json(self.server.url, f"/api/entries/{gap_enc}?clearance=1")
        st5, _, rec5 = api_json(self.server.url, f"/api/entries/{gap_enc}?clearance=5")
        self.assertEqual(st1, 200)
        self.assertEqual(st5, 200)
        self.assertTrue(rec1["entry"]["locked"])
        self.assertEqual(rec1["entry"]["bodyMarkdown"], "")
        self.assertFalse(rec5["entry"]["locked"])
        self.assertGreater(len(rec5["entry"]["bodyMarkdown"]), 100)

        st_all5, _, all5 = api_json(self.server.url, make_query("/api/entries", clearance=5))
        self.assertEqual(st_all5, 200)
        self.assertEqual(sum(1 for e in all5["entries"] if e.get("locked", False)), 0)

    def test_media_database_png_200_and_206(self) -> None:
        disk_path = MEDIA_DIR / "Database.png"
        disk_bytes = disk_path.read_bytes()
        expected_len = len(disk_bytes)

        status, headers, data = http_raw(self.server.url, "/api/media/Database.png")
        self.assertEqual(status, 200)
        self.assertTrue(headers.get("content-type", "").startswith("image/png"))
        self.assertEqual(headers.get("accept-ranges"), "bytes")
        self.assertEqual(data, disk_bytes)

        status_r, headers_r, data_r = http_raw(
            self.server.url,
            "/api/media/Database.png",
            headers={"Range": "bytes=0-1023"},
        )
        self.assertEqual(status_r, 206)
        self.assertTrue(headers_r.get("content-type", "").startswith("image/png"))
        self.assertEqual(headers_r.get("content-range"), f"bytes 0-1023/{expected_len}")
        self.assertEqual(headers_r.get("content-length"), "1024")
        self.assertEqual(data_r, disk_bytes[:1024])

    def test_all_media_assets_return_200(self) -> None:
        files = sorted(p for p in MEDIA_DIR.iterdir() if p.is_file())
        self.assertGreaterEqual(len(files), 16)
        for path in files:
            encoded = urllib.parse.quote(path.name, safe="")
            with self.subTest(media=path.name):
                status, headers, data = http_raw(self.server.url, f"/api/media/{encoded}")
                self.assertEqual(status, 200)
                self.assertEqual(len(data), path.stat().st_size)
                self.assertNotEqual(headers.get("content-type", ""), "")

    def test_extended_govt_db_schema_present(self) -> None:
        status, _, body = api_json(self.server.url, make_query("/api/entries", clearance=5))
        self.assertEqual(status, 200)
        entries = body["entries"]
        content_entries = [
            e
            for e in entries
            if e["id"] not in {"Ouroboros Database", "⌘-☡", "⌘-⟿", "⌘-⍠"}
            and e["category"] not in {"Studio Hub"}
        ]
        self.assertGreater(len(content_entries), 0)
        expected_fields = (
            "classification",
            "status",
            "affiliations",
            "knownLocations",
            "timeline",
            "originOrganization",
            "relatedIds",
            "metadata",
        )
        populated_any = sum(
            1
            for e in content_entries
            if any(e.get(f) for f in expected_fields)
        )
        self.assertGreater(
            populated_any,
            0,
            "No dossiers expose extended government-DB metadata fields yet.",
        )

    def test_sections_and_referenced_by_api_contract(self) -> None:
        znac_enc = urllib.parse.quote("⌺-⚚", safe="")
        st_z, _, z_body = api_json(self.server.url, f"/api/entries/{znac_enc}?clearance=5")
        self.assertEqual(st_z, 200)
        z_entry = z_body["entry"]
        self.assertIn("sections", z_entry, "Expected sections[] TOC array on GET /api/entries/:id")
        self.assertIsInstance(z_entry["sections"], list)
        self.assertGreater(len(z_entry["sections"]), 0)
        for sec in z_entry["sections"]:
            self.assertIn("id", sec)
            self.assertIn("title", sec)
            self.assertIn("level", sec)

        sys_enc = urllib.parse.quote("⌘-⍌", safe="")
        st_s, _, s_body = api_json(self.server.url, f"/api/entries/{sys_enc}?clearance=5")
        self.assertEqual(st_s, 200)
        s_entry = s_body["entry"]
        self.assertIn(
            "referencedBy",
            s_entry,
            "Expected referencedBy[] backlinks array on GET /api/entries/:id",
        )
        ref_ids = {r["id"] for r in s_entry["referencedBy"]}
        self.assertIn("Ouroboros Database", ref_ids)
        for ref in s_entry["referencedBy"]:
            self.assertIn(ref["clearance"], CLEARANCE_NAMES)
            self.assertIn("title", ref)
            self.assertIn("category", ref)

    def test_unmatched_api_returns_404_json(self) -> None:
        status, headers, body = api_json(self.server.url, "/api/nonexistent-route-check")
        self.assertEqual(status, 404)
        self.assertIn("application/json", headers.get("content-type", ""))
        self.assertEqual(body.get("error"), "API_NOT_FOUND")


class TestT1IngestContracts(unittest.TestCase):
    def test_miraheze_ingest_json_and_multipart_isolated(self) -> None:
        live_entries = DATA_DIR / "entries.json"
        hash_before = _sha256_file(live_entries)

        xml_doc = """<?xml version="1.0" encoding="UTF-8"?>
<mediawiki>
  <page>
    <title>Synthetic Sector Survey</title>
    <ns>0</ns>
    <id>9101</id>
    <revision>
      <timestamp>2026-01-02T03:04:05Z</timestamp>
      <contributor><username>SyntheticContributorHandle</username></contributor>
      <text xml:space="preserve">== Overview ==
Routine survey dossier logged under [[Locations]].</text>
    </revision>
  </page>
</mediawiki>"""

        xml_doc_2 = """<?xml version="1.0" encoding="UTF-8"?>
<mediawiki>
  <page>
    <title>Synthetic Relay Addendum</title>
    <ns>0</ns>
    <id>9102</id>
    <revision>
      <timestamp>2026-01-03T03:04:05Z</timestamp>
      <contributor><username>SyntheticContributorTwo</username></contributor>
      <text xml:space="preserve">== Summary ==
Cross-referenced with [[Communications]].</text>
    </revision>
  </page>
</mediawiki>"""

        with IsolatedServer(mode="cold") as srv:
            _, _, before_status = api_json(srv.url, "/api/system/status")
            st1, _, res1 = api_json(
                srv.url, "/api/ingest/miraheze", method="POST", payload={"xml": xml_doc}
            )
            self.assertEqual(st1, 200)
            self.assertEqual(res1["imported"], 1)
            self.assertEqual(
                res1["status"]["totalEntries"], before_status["totalEntries"] + 1
            )

            mp_body, mp_ct = build_multipart(
                "file", "synthetic.xml", xml_doc_2.encode("utf-8"), "application/xml"
            )
            st2, _, raw2 = http_raw(
                srv.url,
                "/api/ingest/miraheze",
                method="POST",
                headers={"Content-Type": mp_ct},
                body=mp_body,
            )
            self.assertEqual(st2, 200)
            res2 = json.loads(raw2.decode("utf-8"))
            self.assertEqual(res2["imported"], 1)
            self.assertEqual(
                res2["status"]["totalEntries"], before_status["totalEntries"] + 2
            )

            st_e, _, entry_res = api_json(
                srv.url, "/api/entries/Synthetic%20Sector%20Survey?clearance=5"
            )
            self.assertEqual(st_e, 200)
            entry = entry_res["entry"]
            self.assertEqual(entry["timestamp"], "[REDACTED]")
            tags_low = {t.lower() for t in entry.get("tags", [])}
            self.assertEqual(
                tags_low & META_TAGS_FORBIDDEN,
                set(),
                "Ingested Miraheze entry emitted forbidden meta tags.",
            )
            self.assertTrue(
                is_in_universe_author_node(entry.get("authorNode", "")),
                "Ingested Miraheze entry leaked non-in-universe authorNode.",
            )

        self.assertEqual(_sha256_file(live_entries), hash_before)

    def test_discord_ingest_json_array_and_multipart_isolated(self) -> None:
        live_entries = DATA_DIR / "entries.json"
        hash_before = _sha256_file(live_entries)

        payload_obj = {
            "channel": {"name": "sector-relay"},
            "messages": [
                {
                    "id": "880011223344",
                    "content": "Encoded transmission received from Sector 9 observatory.",
                    "author": {"username": "SyntheticRelayPerson"},
                }
            ],
        }
        payload_arr = [
            {
                "id": "880011223355",
                "content": "Secondary relay confirmation packet logged.",
                "author": {"username": "SyntheticRelayPersonTwo"},
            }
        ]
        payload_mp = {
            "channel": {"name": "archive-dispatch"},
            "messages": [
                {
                    "id": "880011223366",
                    "content": "Tertiary dispatch transcript attached.",
                    "author": {"username": "SyntheticRelayPersonThree"},
                }
            ],
        }

        with IsolatedServer(mode="cold") as srv:
            _, _, before_status = api_json(srv.url, "/api/system/status")

            st1, _, res1 = api_json(
                srv.url, "/api/ingest/discord", method="POST", payload=payload_obj
            )
            self.assertEqual(st1, 200)
            self.assertEqual(res1["mode"], "json-import")
            self.assertEqual(res1["imported"], 1)

            st2, _, res2 = api_json(
                srv.url, "/api/ingest/discord", method="POST", payload=payload_arr
            )
            self.assertEqual(st2, 200)
            self.assertEqual(res2["mode"], "json-import")
            self.assertEqual(res2["imported"], 1)

            mp_body, mp_ct = build_multipart(
                "file",
                "export.json",
                json.dumps(payload_mp).encode("utf-8"),
                "application/json",
            )
            st3, _, raw3 = http_raw(
                srv.url,
                "/api/ingest/discord",
                method="POST",
                headers={"Content-Type": mp_ct},
                body=mp_body,
            )
            self.assertEqual(st3, 200)
            res3 = json.loads(raw3.decode("utf-8"))
            self.assertEqual(res3["mode"], "json-import")
            self.assertEqual(res3["imported"], 1)
            self.assertEqual(
                res3["status"]["totalEntries"], before_status["totalEntries"] + 3
            )

            st_list, _, list_body = api_json(
                srv.url, make_query("/api/entries", q="Encoded transmission", clearance=5)
            )
            self.assertEqual(st_list, 200)
            self.assertGreaterEqual(len(list_body["entries"]), 1)
            ingested = list_body["entries"][0]
            self.assertEqual(ingested["timestamp"], "[REDACTED]")
            self.assertTrue(
                is_in_universe_author_node(ingested.get("authorNode", "")),
                "Ingested Discord JSON entry leaked non-in-universe authorNode.",
            )
            self.assertNotIn("SyntheticRelayPerson", ingested.get("title", ""))

        self.assertEqual(_sha256_file(live_entries), hash_before)


if __name__ == "__main__":
    unittest.main()
