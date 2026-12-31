"""Tier 1 E2E tests: Archive data depth, dossier splits, canon targets,
link graph & orphan integrity, privacy-safe leak hygiene, typos, media refs,
and structured govt-DB metadata completeness.
"""

from __future__ import annotations

import re
import unittest
import urllib.parse
from typing import Any

from tests.e2e.e2e_harness import (
    MEDIA_DIR,
    OUROBOROS_CATEGORIES,
    IsolatedServer,
    analyze_graph,
    api_json,
    build_entry_lookup,
    extract_media_filenames,
    extract_wiki_links,
    format_leaks,
    http_raw,
    make_query,
    resolve_target,
    scan_entry_leaks,
)

_RAW_JS_RE = re.compile(r"(?:\bundefined\b|\[object Object\]|\bNaN\b)")
_RAW_WIKI_TABLE_RE = re.compile(r"\{\|")
_RAW_FILE_LINK_RE = re.compile(r"\[\[File:", re.IGNORECASE)
_RAW_TRIPLE_QUOTE_RE = re.compile(r"'''")
_RAW_S_TAG_RE = re.compile(r"</?s>", re.IGNORECASE)
_RAW_DOUBLE_EQ_RE = re.compile(r"(?:^|\n)==[^=\n]+==\s*(?:\n|$)")
_RAW_UNDERSCORE_HR_RE = re.compile(r"(?:^|\n)_{4,}\s*(?:\n|$)")


def _redact_target(target: str) -> str:
    if target.strip().lower().startswith("user:"):
        return "<REDACTED_USER_LINK>"
    return target


class TestT1DataHygiene(unittest.TestCase):
    server: IsolatedServer
    entries: list[dict[str, Any]]
    aliases: dict[str, str]
    lookup: dict[str, dict[str, Any]]

    @classmethod
    def setUpClass(cls) -> None:
        cls.server = IsolatedServer(mode="cold").start()
        st, _, status_body = api_json(cls.server.url, "/api/system/status")
        assert st == 200, f"Status fetch failed: {st}"
        cls.aliases = status_body.get("aliases") or {}
        st_e, _, body = api_json(cls.server.url, make_query("/api/entries", clearance=5))
        assert st_e == 200, f"Entries fetch failed: {st_e}"
        cls.entries = body["entries"]
        cls.lookup = build_entry_lookup(cls.entries)

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.stop()

    def test_no_duplicate_ids_or_titles(self) -> None:
        seen_ids: dict[str, int] = {}
        seen_titles: dict[str, int] = {}
        for e in self.entries:
            eid = str(e["id"])
            title_key = str(e["title"]).strip().lower()
            seen_ids[eid] = seen_ids.get(eid, 0) + 1
            seen_titles[title_key] = seen_titles.get(title_key, 0) + 1
        dup_ids = [k for k, v in seen_ids.items() if v > 1]
        dup_titles = [k for k, v in seen_titles.items() if v > 1]
        self.assertEqual(dup_ids, [], f"Duplicate IDs: {dup_ids}")
        self.assertEqual(dup_titles, [], f"Duplicate titles: {dup_titles}")

    def test_all_categories_valid_and_timestamps_redacted(self) -> None:
        invalid_cats = [
            e["id"] for e in self.entries if e.get("category") not in OUROBOROS_CATEGORIES
        ]
        bad_ts = [e["id"] for e in self.entries if e.get("timestamp") != "[REDACTED]"]
        forbidden_ids = [e["id"] for e in self.entries if e["id"] in ("ORB-WIKI-003", "OBDT-WIKI-003")]
        self.assertEqual(invalid_cats, [])
        self.assertEqual(bad_ts, [])
        self.assertEqual(forbidden_ids, [])

    def test_dossier_depth_entities_factions_systems_locations(self) -> None:
        target_categories = {"Entities", "Factions", "Systems", "Locations"}
        hub_titles = {"entities", "factions", "systems", "locations", "offline"}
        short_dossiers = []
        for e in self.entries:
            if e.get("category") not in target_categories:
                continue
            if e.get("isHub") or e.get("title", "").strip().lower() in hub_titles:
                continue
            body_len = len(e.get("bodyMarkdown") or "")
            if body_len < 240:
                short_dossiers.append((e["id"], e["category"], body_len))
        self.assertEqual(
            short_dossiers,
            [],
            f"Content dossiers below 240-char minimum depth ({len(short_dossiers)}): {short_dossiers[:15]}",
        )

    def test_orb_ent_017_split_into_standalone_dossiers(self) -> None:
        required_splits = ["Ethel", "Lie MuZhi", "Sophas", "Sichuan"]
        recommended_splits = ["Asato", "Krusen", "Overtime", "Lucien", "Eious", "Elias"]
        missing_required = [
            name
            for name in required_splits
            if resolve_target(name, self.lookup, self.aliases) is None
        ]
        missing_recommended = [
            name
            for name in recommended_splits
            if resolve_target(name, self.lookup, self.aliases) is None
        ]
        self.assertEqual(
            missing_required,
            [],
            f"Missing standalone OBDT-ENT-017 split dossiers: {missing_required}",
        )
        self.assertEqual(
            missing_recommended,
            [],
            f"Missing secondary standalone OBDT-ENT-017 split dossiers: {missing_recommended}",
        )

    def test_dominion_of_pinzhao_and_enriched_factions(self) -> None:
        pinzhao = resolve_target("DOMINION OF PINZHAO", self.lookup, self.aliases)
        self.assertIsNotNone(pinzhao, "Missing newly discovered DOMINION OF PINZHAO dossier.")
        assert pinzhao is not None
        self.assertGreaterEqual(len(pinzhao.get("bodyMarkdown") or ""), 600)

        for faction_name in ("Eden Point", "Artificial Mutation Plant (AMP)"):
            with self.subTest(faction=faction_name):
                entry = resolve_target(faction_name, self.lookup, self.aliases)
                self.assertIsNotNone(entry, f"Missing faction dossier: {faction_name}")
                assert entry is not None
                self.assertGreaterEqual(
                    len(entry.get("bodyMarkdown") or ""),
                    600,
                    f"{faction_name} still appears stub-length ({len(entry.get('bodyMarkdown') or '')} chars).",
                )

    def test_systems_and_studio_hub_targets_resolved(self) -> None:
        for target in ("Oath", "Spectors", "Identities", "Dementors"):
            with self.subTest(target=target):
                self.assertIsNotNone(
                    resolve_target(target, self.lookup, self.aliases),
                    f"Unresolved canonical hub/system target: {target}",
                )

        systems_entry = resolve_target("Systems", self.lookup, self.aliases)
        self.assertIsNotNone(systems_entry)
        assert systems_entry is not None
        sys_links = {
            lk["target"].replace("_", " ").strip().lower()
            for lk in extract_wiki_links(systems_entry.get("bodyMarkdown") or "")
        }
        self.assertIn(
            "timeline alpha, daeya",
            sys_links,
            "Systems hub must link [[Timeline Alpha, Daeya]].",
        )

    def test_zero_broken_wiki_links(self) -> None:
        graph = analyze_graph(self.entries, self.aliases)
        redacted_broken = [
            (src, _redact_target(target)) for src, target in graph["broken_links"]
        ]
        self.assertEqual(
            redacted_broken,
            [],
            f"Broken [[X]] links ({len(redacted_broken)}): {redacted_broken[:20]}",
        )

    def test_zero_orphaned_dossiers(self) -> None:
        graph = analyze_graph(self.entries, self.aliases)
        orphans = graph["orphans"]
        self.assertEqual(
            orphans,
            [],
            f"Orphaned dossiers with zero incoming links ({len(orphans)}): {orphans[:25]}",
        )

    def test_zero_leak_hygiene_all_entries(self) -> None:
        all_leaks: list[tuple[str, str, int]] = []
        for entry in self.entries:
            all_leaks.extend(scan_entry_leaks(entry))
        self.assertEqual(
            all_leaks,
            [],
            "In-universe hygiene violations detected (redacted):\n" + format_leaks(all_leaks),
        )

    def test_znac_typos_scrubbed(self) -> None:
        znac = resolve_target("Znac", self.lookup, self.aliases)
        self.assertIsNotNone(znac)
        assert znac is not None
        body = znac.get("bodyMarkdown") or ""
        prose_only = re.sub(r"/api/media/[^\s)\"']+", "", body)
        self.assertFalse(
            re.search(r"!\[Znac:Manipulation\]\(/api/media/Znac_Simulation_Icon\.png\)", body),
            "OBDT-WIKI-029 still labels Znac_Simulation_Icon.png as Znac:Manipulation.",
        )
        self.assertFalse(
            "pouring smth into" in prose_only.lower(),
            "OBDT-WIKI-029 still contains 'pouring smth into' typo.",
        )
        self.assertFalse(
            "Culzeniatempicon.webp" in body,
            "OBDT-WIKI-029 still contains OOC Credits icon Culzeniatempicon.webp.",
        )

    def test_media_references_complete_and_special_filenames(self) -> None:
        disk_files = {p.name for p in MEDIA_DIR.iterdir() if p.is_file()}
        referenced: set[str] = set()
        missing: list[tuple[str, str]] = []
        for entry in self.entries:
            for fname in extract_media_filenames(entry):
                referenced.add(fname)
                if fname not in disk_files:
                    missing.append((entry["id"], fname))
        self.assertEqual(missing, [], f"Broken media references: {missing}")

        for special in ("Znac_Acuterejviscera_Icon.png.png", "Znac-Manipulation_Icon.png"):
            with self.subTest(special_media=special):
                self.assertIn(special, disk_files)
                enc = urllib.parse.quote(special, safe="")
                st, _, data = http_raw(self.server.url, f"/api/media/{enc}")
                self.assertEqual(st, 200)
                self.assertGreater(len(data), 0)

    def test_zero_raw_js_notations_and_unconverted_wikitext(self) -> None:
        issues: list[str] = []
        checks = [
            ("raw_js_notation", _RAW_JS_RE),
            ("raw_wikitable", _RAW_WIKI_TABLE_RE),
            ("raw_file_link", _RAW_FILE_LINK_RE),
            ("raw_triple_quote", _RAW_TRIPLE_QUOTE_RE),
            ("raw_s_tag", _RAW_S_TAG_RE),
            ("raw_double_eq", _RAW_DOUBLE_EQ_RE),
            ("raw_underscore_hr", _RAW_UNDERSCORE_HR_RE),
        ]
        for entry in self.entries:
            body = entry.get("bodyMarkdown") or ""
            for label, pat in checks:
                hits = pat.findall(body)
                if hits:
                    issues.append(f"{entry['id']}: category={label} count={len(hits)}")
        self.assertEqual(issues, [], "Formatting defects detected:\n" + "\n".join(issues))

    def test_rich_structured_metadata_and_declassified_hub_link(self) -> None:
        content_entries = [
            e
            for e in self.entries
            if e["id"] not in {"Ouroboros Database", "⌘-☡", "⌘-⟿", "⌘-⎙", "⌘-⍠"}
            and e["category"] not in {"Studio Hub"}
        ]
        ext_fields = (
            "classification",
            "status",
            "affiliations",
            "knownLocations",
            "timeline",
            "originOrganization",
            "metadata",
        )
        enriched = sum(1 for e in content_entries if any(e.get(f) for f in ext_fields))
        ratio = enriched / max(1, len(content_entries))
        self.assertGreaterEqual(
            ratio,
            0.75,
            f"Expected >=75% of content dossiers to carry structured govt-DB metadata (got {enriched}/{len(content_entries)} = {ratio:.1%}).",
        )

        comms_hub = resolve_target("⌘-⟿", self.lookup, self.aliases)
        self.assertIsNotNone(comms_hub)
        assert comms_hub is not None
        links = {
            lk["target"].replace("_", " ").strip().lower()
            for lk in extract_wiki_links(comms_hub.get("bodyMarkdown") or "")
        }
        self.assertIn(
            "declassified transcriptions",
            links,
            "⌘-⟿ must link [[Declassified Transcriptions]].",
        )


if __name__ == "__main__":
    unittest.main()
