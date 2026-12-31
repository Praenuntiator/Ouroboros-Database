import type { DossierEntry } from '../types.js';

/**
 * Canonical Ouroboros Database Unicode notation system.
 * Derived from Host (`0S✺`) and The Studio class glyphs (`見`, `⤫`, `🌢`).
 * Designations follow `X-Y` where:
 *  - `X` is the primary classification glyph (replacing OBDT-TYPE prefixes).
 *  - `Y` is a unique bijective base-20 sequence over 20 distinct Greek lowercase glyphs.
 * Clearances are strictly decoupled from designations and classification boxes.
 */
export const INDEX_GLYPHS = [
  'α', 'β', 'γ', 'δ', 'ε', 'ζ', 'η', 'θ', 'κ', 'λ',
  'μ', 'ξ', 'π', 'ρ', 'σ', 'τ', 'φ', 'χ', 'ψ', 'ω',
] as const;

export function encodeGlyphIndex(index: number): string {
  let n = index;
  let out = '';
  do {
    out = INDEX_GLYPHS[n % INDEX_GLYPHS.length] + out;
    n = Math.floor(n / INDEX_GLYPHS.length) - 1;
  } while (n >= 0);
  return out;
}

const WIKI_NOTATION_MAP: Record<
  string,
  { id?: string; classification: string; status: string }
> = {
  // Hubs & Root Index
  'Ouroboros Database': { classification: '⌘', status: '0S' },
  'OBDT-WIKI-020': { id: '⌘-α', classification: '⌘', status: '0S' }, // Entities
  'OBDT-WIKI-021': { id: '⌘-β', classification: '⌘', status: '0S' }, // Factions
  'OBDT-WIKI-022': { id: '⌘-γ', classification: '⌘', status: '0S' }, // Locations
  'OBDT-WIKI-024': { id: '⌘-δ', classification: '⌘', status: '0S' }, // Studio Hub
  'OBDT-WIKI-025': { id: '⌘-ε', classification: '⌘', status: '0S' }, // Prime//Omega Hub
  'OBDT-WIKI-030': { id: '⌘-ζ', classification: '⌘', status: '0S' }, // Systems

  // Studio Canon (Host explicitly defines `0S✺` in its body text)
  'OBDT-WIKI-013': { id: '⸿-α', classification: '⸿', status: '0S✺' }, // Host (Ħ-0)
  'OBDT-WIKI-012': { id: '⸿-β', classification: '⸿', status: '0S✺' }, // ☎

  // Prime//Omega & Cosmology
  'OBDT-WIKI-017': { id: '⸿-γ', classification: '⸿', status: '0U⇄' }, // Eternal Cycle, Timeline Ω
  'OBDT-WIKI-016': { id: '⸿-δ', classification: '⸿◈', status: '0S⧖' }, // Homo sapien subterraneus
  'OBDT-WIKI-006': { id: '⸿-ε', classification: '⸿⌖', status: '◌S⧖' }, // Nexus.021

  // Restricted Incidents & Logs
  'OBDT-WIKI-009': { id: '⸿-ζ', classification: '⸿☩', status: '◫X' }, // 1959-10-11
  'OBDT-WIKI-010': { id: '⸿-η', classification: '⸿☩', status: '◫Q' }, // THE TITAN AND THE TYRANT
  'OBDT-WIKI-014': { id: '⸿-θ', classification: '⸿☩', status: '◫U' }, // Matter Examination (#005)
  'OBDT-WIKI-015': { id: '⸿-κ', classification: '⸿☩', status: '◫U' }, // 005 TESTLOG 1

  // Systems & Regional Reference
  'OBDT-WIKI-029': { id: '⌺-α', classification: '⌺', status: '0S' }, // Znac
  'OBDT-WIKI-033': { id: '⌖-α', classification: '⌖', status: '0S' }, // Timeline Alpha, Daeya

  // Communications & Transcripts
  'OBDT-WIKI-007': { id: '※-α', classification: '※', status: '◫S' }, // Declassified Transcriptions
  'OBDT-WIKI-018': { id: '※-β', classification: '※', status: '◌Q✺' }, // Recording: Gap
};

export function enrichWikiEntryNotation(entry: DossierEntry): DossierEntry {
  const mapped = WIKI_NOTATION_MAP[entry.id];
  if (!mapped) {
    return entry;
  }
  const extraAliases =
    entry.id === 'OBDT-WIKI-013'
      ? Array.from(new Set([...(entry.aliases ?? []), 'Ħ-0']))
      : entry.aliases;

  return {
    ...entry,
    id: mapped.id ?? entry.id,
    classification: entry.classification || mapped.classification,
    status: entry.status || mapped.status,
    ...(extraAliases ? { aliases: extraAliases } : {}),
  };
}

export function buildSymbolKeyEntry(): DossierEntry {
  return {
    id: '⌘-κ',
    title: 'Symbol Key',
    source: 'LOCAL',
    clearance: 1,
    category: 'Prime//Omega Hub',
    timestamp: '[REDACTED]',
    authorNode: 'Ouroboros Database',
    summary:
      'Reference specification for the Ouroboros Database X-Y glyph designations, Unicode classifications, and Host-style status codes.',
    classification: '⌘',
    status: '0S',
    aliases: ['Notation Key', 'Unicode Key', 'Classification Key', 'Status Key', 'Designation Key'],
    originOrganization: 'Ouroboros Database',
    tags: ['reference', 'notation', 'symbols', 'designations', 'classification', 'status'],
    media: [],
    relatedIds: ['⸿-α', '⸿-β', '見-α', '⤫-α', '🌢-α'],
    metadata: {
      Designation: '⌘-κ',
      'Notation Origin': 'Ħ-0 / 0S✺',
      'Designation Pattern': 'X-Y',
      'Status Grammar': '[EXISTENCE][STATE][MODIFIER]',
    },
    bodyMarkdown: [
      '## SYMBOL KEY — DATABASE NOTATION SPECIFICATION',
      '',
      '> **ARCHIVE DESIGNATION:** ⌘-κ',
      '> **CLASSIFICATION:** ⌘',
      '> **STATUS:** 0S',
      '> **CANON PRECEDENT:** [[Host]] (`0S✺`) · [[Spectors]] (`見`) · [[Identities]] (`⤫`) · [[Dementors]] (`🌢`)',
      '',
      'To preserve archive density and decouple record taxonomy from operator credentials, the Ouroboros Database encodes **RECORD DESIGNATIONS** (`X-Y`), **CLASSIFICATION**, and **STATUS** using compact Unicode glyph sequences derived from the notation established in [[Host]] (`Ħ-0`, status `0S✺`).',
      '',
      'Clearance tiers (`Visitor` through `Administrator`) are strictly separated under the **CLEARANCE** field and never appear inside **DESIGNATION** or **CLASSIFICATION** boxes.',
      '',
      '---',
      '',
      '## 1. RECORD DESIGNATION FORMAT (`X-Y`)',
      '',
      'Every indexed archive record carries a unique glyph designation replacing legacy alphanumeric identifiers:',
      '',
      '`X` **-** `Y`',
      '',
      '- **`X` (Type Prefix Glyph):** The primary single glyph from the record\'s classification (table below). Replaces legacy type abbreviations.',
      '- **`Y` (Unique Index Sequence):** A deterministic bijective base-20 sequence over twenty distinct lowercase Greek glyphs (replacing decimal numbering). After the 20th record (`ω`) in a type bucket, indexing continues with two-glyph sequences (`αα`, `αβ`, … `ωω`, yielding 420 unique identifiers per type in at most two glyphs).',
      '- The root terminal page (`OFFLINE`) retains its node identifier `Ouroboros Database`.',
      '',
      '### Base-20 Index Glyph Table (`Y`)',
      '',
      '| Position | 01 | 02 | 03 | 04 | 05 | 06 | 07 | 08 | 09 | 10 |',
      '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
      '| **Glyph** | `α` | `β` | `γ` | `δ` | `ε` | `ζ` | `η` | `θ` | `κ` | `λ` |',
      '| **Code** | `U+03B1` | `U+03B2` | `U+03B3` | `U+03B4` | `U+03B5` | `U+03B6` | `U+03B7` | `U+03B8` | `U+03BA` | `U+03BB` |',
      '',
      '| Position | 11 | 12 | 13 | 14 | 15 | 16 | 17 | 18 | 19 | 20 |',
      '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
      '| **Glyph** | `μ` | `ξ` | `π` | `ρ` | `σ` | `τ` | `φ` | `χ` | `ψ` | `ω` |',
      '| **Code** | `U+03BC` | `U+03BE` | `U+03C0` | `U+03C1` | `U+03C3` | `U+03C4` | `U+03C6` | `U+03C7` | `U+03C8` | `U+03C9` |',
      '',
      '---',
      '',
      '## 2. CLASSIFICATION & `X` PREFIX SYMBOLS',
      '',
      'A classification code consists of one primary glyph (`X`) identifying record domain or lineage, optionally followed by a secondary qualifier with no spaces.',
      '',
      '| Symbol | Code Point | Classification Meaning | Archive Scope |',
      '| :---: | :--- | :--- | :--- |',
      '| `⸿` | `U+2E3F` | **Anomalous / Extra-Cyclic** | Extra-cyclic topology, recursive constructs, conceptual singularities, esoteric logs, and composite qualifiers |',
      '| `◈` | `U+25C8` | **Entity / Anomalous Subject** | Operational subjects, anomalous entities, operatives, specimens, and active field dossiers |',
      '| `◇` | `U+25C7` | **Baseline / Civil Record** | Non-anomalous civilians, baseline observers, domestic residents, and civil registries |',
      '| `⬢` | `U+2B22` | **Organization / Faction** | Sovereign states, corporations, military commands, guilds, syndicates, and institutions |',
      '| `⌖` | `U+2316` | **Geographic / Site Survey** | Regions, cities, territories, islands, vaults, headquarters, and subterranean networks |',
      '| `⌺` | `U+233A` | **System / Armament Spec** | Power systems, weapons, armor, relics, technology frameworks, and equipment manifests |',
      '| `☩` | `U+2629` | **Incident / Breach Log** | Crisis reports, facility breaches, outbreaks, catastrophic impacts, and containment logs |',
      '| `⌘` | `U+2318` | **Index / Category Hub** | Master terminal hubs, directory indexes, and reference specifications |',
      '| `※` | `U+203B` | **Communication / Intercept** | Radio intercepts, broadcasts, diplomatic relays, declassified transcripts, and audio archives |',
      '| `見` | `U+FA0A` | **Studio Executive** | Subsidiary tier designation for [[Spectors]] |',
      '| `⤫` | `U+292B` | **Studio Operative** | Subsidiary tier designation for [[Identities]] |',
      '| `🌢` | `U+1F322` | **Studio Inhabitant** | Subsidiary tier designation for [[Dementors]] |',
      '| `⊘` | `U+2298` | **Access Restricted / Sealed** | Displayed in classification and status cells when a record exceeds active operator clearance |',
      '',
      '### Composite Classification Examples',
      '',
      '| Code | Reading | Example Record |',
      '| :---: | :--- | :--- |',
      '| `⸿` | Pure anomalous / extra-cyclic record | [[Host]] (`⸿-α`) · [[Mythos Save 2 — Gate I: AWAKE]] (`⸿-αθ`) · [[Dark-Scape]] |',
      '| `⸿◈` | Conceptual or omniversal anomalous entity | [[Glaciō Apollyōn]] · [[Homo sapien subterraneus]] (`⸿-δ`) |',
      '| `⸿⌖` | Manifested, mobile, or collapsed anomalous site | [[Biomechanias]] · [[Times Fallen: Heredia (2024)]] · [[Qxituan Mountains]] |',
      '| `⸿⌺` | Conceptual / metaphysical relic or system | [[F.P — Loose Severance & World\'s Fragment]] (`⸿-αλ`) |',
      '| `⸿☩` | Realm-scale or archival anomalous incident | [[005 TESTLOG 1]] (`⸿-κ`) · [[1959-10-11]] (`⸿-ζ`) · [[Incident Report: Jyorvn Cathedral Impact]] |',
      '| `⸿見` | Classified protocol producing Studio Executives | [[Project Spectator]] (`⸿-αφ`) |',
      '',
      '---',
      '',
      '## 3. STATUS CODE GRAMMAR',
      '',
      'Status codes follow the three-slot positional grammar established by [[Host]] (`0S✺` — **Existent, Stable. Broadcast**):',
      '',
      '`[SLOT 1: EXISTENCE]` + `[SLOT 2: STABILITY / STATE]` + `[SLOT 3: MODIFIER (0–2)]`',
      '',
      '### Slot 1 — Existence / Presence',
      '',
      '| Symbol | Meaning | Applied Conditions |',
      '| :---: | :--- | :--- |',
      '| `0` | **Existent** | Confirmed present or operational *(canon: [[Host]])* |',
      '| `1` | **Non-Existent / Terminated** | Dissolved, collapsed, destroyed, or ended signal/state |',
      '| `◌` | **Missing / Silent / Unknown** | MIA, missing, zero telemetry, or unverified presence |',
      '| `◫` | **Archived / Sealed** | Historical dossier, concluded protocol, or sealed archival record |',
      '',
      '### Slot 2 — Stability / Operational State',
      '',
      '| Symbol | Meaning | Applied Conditions |',
      '| :---: | :--- | :--- |',
      '| `S` | **Stable / Active** | Standard operational or steady baseline state *(canon: [[Host]])* |',
      '| `U` | **Unstable / Volatile / Contested** | High volatility, disruption, rifting, active conflict, or recursion |',
      '| `D` | **Degraded / Impaired** | Damaged, depleted, incapacitated, comatose, injured, or stranded |',
      '| `Q` | **Quarantined / Restricted / Detained** | Detained, in custody, lockdown, isolated, or access-sealed perimeter |',
      '| `X` | **Breached / Critical / Hostile** | Breached, overrun, compromised, uncontained, at large, or hostile |',
      '',
      '### Slot 3 — Condition & Vector Modifiers (Optional)',
      '',
      '| Symbol | Meaning | Applied Conditions |',
      '| :---: | :--- | :--- |',
      '| `✺` | **Broadcast / Signal** | Active or intercepted broadcast, transmission, hijack, or audio feed *(canon: [[Host]])* |',
      '| `▲` | **Alert / Hazard / Escalation** | Active threat alert, siege, hazard, offensive, or heightened warning |',
      '| `⧖` | **Monitored / Pending** | Active observation, field evaluation, pending verification, or ongoing review |',
      '| `†` | **Fatality / Loss / Disputed** | Logged death, disappearance, corrupted loss, or disputed fatality record |',
      '| `⇄` | **Mobile / Displaced / Transit** | Wandering, roaming, relocated, mobile anomaly, or extra-cyclic transit |',
      '| `⊘` | **Access Restricted** | Displayed alone when the dossier is locked above active clearance |',
      '',
      '---',
      '',
      '## 4. ARCHIVE READING EXAMPLES',
      '',
      '| Record | Designation | Class | Status | Decoded Reading |',
      '| :--- | :---: | :---: | :---: | :--- |',
      '| [[Host]] | `⸿-α` | `⸿` | `0S✺` | Extra-cyclic entity — Existent, Stable, Broadcast |',
      '| [[Spectors]] | `見-α` | `見` | `0S` | Studio Executive — Existent, Stable |',
      '| [[Fractura Foundation]] | `⬢-β` | `⬢` | `0S` | Organization (index 2) — Existent, Stable |',
      '| [[TMDC Tower]] | `⌖-λ` | `⌖` | `0S` | Geographic site — Existent, Stable |',
      '| [[Symbol Key]] | `⌘-κ` | `⌘` | `0S` | Index / Reference dossier — Existent, Stable |',
      '| [[Mythos Save 2 — Gate I: AWAKE]] | `⸿-αθ` | `⸿` | `0U⇄` | Recursive topology — Existent, Unstable, Displaced/Transit |',
      '| [[Zailoe Emergency Radio Broadcast]] | `※-δ` | `※` | `1S✺` | Communication — Terminated signal, Verified/Stable, Broadcast |',
      '| [[Corrupted Record — FILE NOT FOUND]] | `⸿-ατ` | `⸿※` | `◌Q†` | Communication — Missing/Corrupted, Quarantined, Loss |',
      '| [[B. D. Muse]] | `◈-α` | `◈` | `0S` | Anomalous entity (index 1) — Existent, Stable |',
      '| [[Krate Altmen]] | `◇-α` | `◇` | `◌S⇄` | Baseline record (index 1) — Missing/Displaced |',
      '| [[OFFLINE]] | `Ouroboros Database` | `⌘` | `0S` | Root Terminal Hub — Existent, Stable |',
      '',
      '---',
      '',
      '## RELATED ARCHIVE RECORDS',
      '',
      '- [[Host]] (`⸿-α`) — Origin of the `0S✺` status notation',
      '- [[☎]] (`⸿-β`) · [[Studio Hub]] (`⌘-δ`) · [[Spectors]] (`見-α`) · [[Identities]] (`⤫-α`) · [[Dementors]] (`🌢-α`)',
      '- [[Prime//Omega Hub]] (`⌘-ε`) · [[Incidents]] (`⌘-η`) · [[Communications]] (`⌘-θ`)',
    ].join('\n'),
  };
}
