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

    def test_zero_redundant_or_invalid_aliases(self) -> None:
        import unicodedata

        def norm_words(text: str) -> set[str]:
            n = unicodedata.normalize("NFKD", text)
            n = "".join(ch for ch in n if not unicodedata.combining(ch))
            n = re.sub(r"[^a-z0-9]+", " ", n.lower()).strip()
            return {w for w in n.split() if w and w not in {"the", "a", "an"}}

        def norm_str(text: str) -> str:
            n = unicodedata.normalize("NFKD", text)
            n = "".join(ch for ch in n if not unicodedata.combining(ch))
            return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", n.lower())).strip()

        issues: list[str] = []
        trivial_prefix_re = re.compile(
            r"^(?:dr\.?|doctor|ms\.?|miss|sir|king|subject|defense unit|elite captain|sc\s*-)\s+",
            re.IGNORECASE,
        )
        for e in self.entries:
            aliases = e.get("aliases") or []
            if not aliases:
                continue
            eid = e["id"]
            title = e["title"]
            cat = e.get("category")
            if cat not in ("Entities", "Locations"):
                issues.append(f"{eid}: alias on non-Entity/Location ({cat}): {aliases}")
                continue
            title_words = norm_words(title)
            title_norm = norm_str(title)
            seen: set[str] = set()
            for a in aliases:
                if not isinstance(a, str) or not a.strip():
                    issues.append(f"{eid}: empty alias")
                    continue
                ak = norm_str(a) or a.strip().lower()
                if ak in seen:
                    issues.append(f"{eid}: duplicate alias {a!r}")
                seen.add(ak)
                aw = norm_words(a)
                if aw and aw.issubset(title_words) and a.strip() != "[+++]":
                    issues.append(f"{eid} ({title}): word-subset redundant alias {a!r}")
                if "(" in a and title_norm and title_norm in ak:
                    issues.append(f"{eid} ({title}): title-wrapper compound alias {a!r}")
                if trivial_prefix_re.match(a.strip()):
                    stripped = trivial_prefix_re.sub("", a.strip())
                    if norm_words(stripped).issubset(title_words) and norm_words(stripped):
                        issues.append(f"{eid} ({title}): trivial-prefix redundant alias {a!r}")
        self.assertEqual(
            issues,
            [],
            f"Redundant or invalid aliases detected ({len(issues)}):\n" + "\n".join(issues[:30]),
        )

    def test_zero_redundant_locations_affiliations_and_relations(self) -> None:
        def norm_str(text: str) -> str:
            return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", str(text).lower())).strip()

        by_id = {e["id"] for e in self.entries}
        issues: list[str] = []
        for e in self.entries:
            eid = e["id"]
            title_norm = norm_str(e["title"])
            kl = e.get("knownLocations") or []
            if e.get("category") == "Locations" and kl:
                issues.append(f"{eid} ({e['title']}): Location entry has knownLocations={kl}")
            seen_kl: set[str] = set()
            for loc in kl:
                lk = norm_str(loc)
                if lk in seen_kl:
                    issues.append(f"{eid}: duplicate knownLocation {loc!r}")
                seen_kl.add(lk)
                if lk == title_norm:
                    issues.append(f"{eid}: self-referential knownLocation {loc!r}")

            affs = e.get("affiliations") or []
            seen_aff: set[str] = set()
            for aff in affs:
                ak = norm_str(aff)
                if ak in seen_aff:
                    issues.append(f"{eid}: duplicate affiliation {aff!r}")
                seen_aff.add(ak)
                if ak == title_norm:
                    issues.append(f"{eid}: self-referential affiliation {aff!r}")

            rids = e.get("relatedIds") or []
            seen_r: set[str] = set()
            for rid in rids:
                if rid == eid:
                    issues.append(f"{eid}: self relatedId")
                elif rid not in by_id:
                    issues.append(f"{eid}: broken relatedId {rid!r}")
                if rid in seen_r:
                    issues.append(f"{eid}: duplicate relatedId {rid!r}")
                seen_r.add(rid)

            tags = e.get("tags") or []
            seen_t: set[str] = set()
            for tag in tags:
                tk = str(tag).strip().lower()
                if tk in seen_t:
                    issues.append(f"{eid}: duplicate tag {tag!r}")
                seen_t.add(tk)

        self.assertEqual(
            issues,
            [],
            f"Redundant locations/affiliations/relations ({len(issues)}):\n" + "\n".join(issues[:30]),
        )

    def test_zero_header_body_table_redundancy(self) -> None:
        forbidden_keys = {
            "record id",
            "classification",
            "status",
            "category",
            "origin node",
            "updated",
            "aliases",
            "known aliases",
            "alias",
            "timeline",
            "known locations",
        }
        name_keys = {
            "full name",
            "legal name",
            "registered name",
            "government name",
            "canonical name",
            "individual name",
            "preferred name",
            "true name",
            "full registered call",
            "operational alias",
            "name",
            "title",
            "designation",
        }

        def norm_str(text: str) -> str:
            return re.sub(r"\s+", " ", re.sub(r"[^a-z0-9]+", " ", str(text).lower())).strip()

        def split_cells(raw_line: str) -> list[str]:
            inner = raw_line.strip().strip("|")
            cells: list[str] = []
            cur: list[str] = []
            depth = 0
            i = 0
            while i < len(inner):
                if inner[i : i + 2] == "[[":
                    depth += 1
                    cur.append("[[")
                    i += 2
                elif inner[i : i + 2] == "]]" and depth > 0:
                    depth -= 1
                    cur.append("]]")
                    i += 2
                elif inner[i] == "|" and depth == 0:
                    cells.append("".join(cur).strip())
                    cur = []
                    i += 1
                else:
                    cur.append(inner[i])
                    i += 1
            cells.append("".join(cur).strip())
            return cells

        issues: list[str] = []
        for e in self.entries:
            eid = e["id"]
            title_norm = norm_str(e["title"])
            org = (e.get("originOrganization") or "").strip()
            node = (e.get("authorNode") or "").strip()
            if org.lower() in {"none", "unknown"}:
                issues.append(f"{eid}: meaningless originOrganization={org!r}")
            elif org and node and org.lower() != node.lower():
                if org.lower() in node.lower() or node.lower() in org.lower():
                    issues.append(f"{eid}: overlapping originOrganization={org!r} & authorNode={node!r}")

            lines = (e.get("bodyMarkdown") or "").splitlines()
            for i, ln in enumerate(lines):
                if not ln.strip().startswith("|"):
                    continue
                if i + 1 < len(lines) and re.match(r"^\s*\|?\s*:?-{3,}", lines[i + 1]):
                    continue
                cells = split_cells(ln)
                if len(cells) != 2 or re.match(r"^:?-+:?$", cells[0]):
                    continue
                k_low = re.sub(r"[*_`]", "", cells[0]).strip().lower()
                if k_low in forbidden_keys:
                    issues.append(f"{eid} ({e['title']}) L{i+1}: duplicate header key {k_low!r}")
                if k_low in name_keys:
                    vp = re.sub(r"\[\[([^\]|]+\|)?([^\]]+)\]\]", r"\2", cells[1])
                    vp = re.sub(r"[*_`]", "", vp).strip()
                    if norm_str(vp) == title_norm:
                        issues.append(f"{eid} ({e['title']}) L{i+1}: {k_low!r} repeats entry title {vp!r}")

        self.assertEqual(
            issues,
            [],
            f"Header/body table redundancy detected ({len(issues)}):\n" + "\n".join(issues[:30]),
        )

    def test_zero_editorial_formatting_or_link_errors(self) -> None:
        provenance_checks = [
            ("non_db", re.compile(r"non-Database")),
            (
                "archived_ext",
                re.compile(
                    r"(?i)\barchived\s+(?:external|mariner|regional|testimony|monograph|article|document|report|record|verse)\b"
                ),
            ),
            ("archived_callout", re.compile(r">\s*\*\*ARCHIVED\s+")),
            (
                "related_records",
                re.compile(r"(?i)(?:Related\s+(?:archive\s+)?records|ARCHIVE\s+READING\s+EXAMPLES)"),
            ),
            ("orb_leak", re.compile(r"\bORB\b")),
            ("l_tier_prose", re.compile(r"\bL[1-5]\b")),
            ("studio_glyph", re.compile(r"[見⤫🌢]")),
            ("prime_omega", re.compile(r"(?i)prime\s*//\s*omega")),
            ("bad_sector_token", re.compile(r"SECTOR:(?:##|000|003)\b")),
        ]

        issues: list[str] = []
        for e in self.entries:
            eid = e["id"]
            title = e["title"]
            body = e.get("bodyMarkdown") or ""
            summary = e.get("summary") or ""
            combined = f"{body}\n{summary}"

            if re.search(r"`\[\[[^\]]+\]\]`", body):
                issues.append(f"{eid}: backtick-wrapped wikilink")
            for m in re.finditer(r"\[\[([^\]|#]+)\|([^\]]+)\]\]", body):
                if m.group(1).strip().lower() == m.group(2).strip().lower():
                    issues.append(f"{eid}: identical pipe link {m.group(0)!r}")
            for m in re.finditer(r"\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]+)?\]\]", body):
                tgt = m.group(1).strip().lower()
                if tgt == title.lower() or tgt == eid.lower():
                    issues.append(f"{eid}: self-link {m.group(0)!r}")
            if re.search(r"(?:^|\n)---+\s*\n+#{1,6}\s+[^\n]+", body):
                issues.append(f"{eid}: horizontal rule immediately before heading")

            lines = body.splitlines()
            if sum(1 for ln in lines if re.match(r"^\s*```", ln)) % 2 != 0:
                issues.append(f"{eid}: unbalanced code fence")

            in_fence = False
            for idx, ln in enumerate(lines, 1):
                if re.match(r"^\s*```", ln):
                    in_fence = not in_fence
                    continue
                if in_fence:
                    continue
                if re.match(r"^ {4,}[^\s\-*+\d]", ln):
                    issues.append(f"{eid} L{idx}: 4-space non-list indent")
                no_double_bt = ln.replace("``", "")
                if no_double_bt.count("`") % 2 != 0:
                    issues.append(f"{eid} L{idx}: odd single backtick")
                no_code = re.sub(r"`[^`]*`", "CODE", ln)
                if no_code.count("**") % 2 != 0:
                    issues.append(f"{eid} L{idx}: unbalanced bold **")

            i = 0
            while i < len(lines):
                if (
                    i + 1 < len(lines)
                    and "|" in lines[i]
                    and re.match(r"^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$", lines[i + 1])
                ):
                    def count_cols(row: str) -> int:
                        r = row.strip().strip("|")
                        r = re.sub(r"\[\[[^\]]+\]\]", "LINK", r).replace("\\|", "PIPE")
                        return len(r.split("|"))

                    hdr_cols = count_cols(lines[i])
                    j = i + 2
                    while j < len(lines) and "|" in lines[j] and lines[j].strip():
                        if count_cols(lines[j]) != hdr_cols:
                            issues.append(f"{eid} L{j+1}: table column count mismatch")
                        j += 1
                    i = j
                else:
                    i += 1

            for label, pat in provenance_checks:
                hit = pat.search(combined)
                if hit:
                    issues.append(f"{eid}: {label} ({hit.group(0)!r})")

        self.assertEqual(
            issues,
            [],
            f"Editorial formatting/link errors detected ({len(issues)}):\n" + "\n".join(issues[:30]),
        )


if __name__ == "__main__":
    unittest.main()
