import type { DossierEntry } from '../types.js';

/**
 * Canonical Ouroboros Database Unicode notation system.
 * Derived from Host (OBDT-WIKI-013: `0S✺`) and The Studio class glyphs (`見`, `⤫`, `🌢`).
 * Clearances are strictly decoupled from classification symbols.
 */
const WIKI_NOTATION_MAP: Record<string, { classification: string; status: string }> = {
  // Hubs & Root Index
  'Ouroboros Database': { classification: '⌘', status: '0S' },
  'OBDT-WIKI-020': { classification: '⌘', status: '0S' }, // Entities
  'OBDT-WIKI-021': { classification: '⌘', status: '0S' }, // Factions
  'OBDT-WIKI-022': { classification: '⌘', status: '0S' }, // Locations
  'OBDT-WIKI-024': { classification: '⌘', status: '0S' }, // Studio Hub
  'OBDT-WIKI-025': { classification: '⌘', status: '0S' }, // Prime//Omega Hub
  'OBDT-WIKI-030': { classification: '⌘', status: '0S' }, // Systems

  // Studio Canon (Host explicitly defines `0S✺` in its body text)
  'OBDT-WIKI-012': { classification: '⸿', status: '0S✺' }, // ☎ (The Studio briefing)
  'OBDT-WIKI-013': { classification: '⸿', status: '0S✺' }, // Host (Ħ-0)

  // Prime//Omega & Cosmology
  'OBDT-WIKI-016': { classification: '⸿◈', status: '0S⧖' }, // Homo sapien subterraneus
  'OBDT-WIKI-017': { classification: '⸿', status: '0U⇄' }, // Eternal Cycle, Timeline Ω

  // Systems & Regional Reference
  'OBDT-WIKI-029': { classification: '⌺', status: '0S' }, // Znac
  'OBDT-WIKI-033': { classification: '⌖', status: '0S' }, // Timeline Alpha, Daeya
  'OBDT-WIKI-006': { classification: '⸿⌖', status: '◌S⧖' }, // Nexus.021

  // Restricted Incidents & Logs
  'OBDT-WIKI-009': { classification: '⸿☩', status: '◫X' }, // 1959-10-11
  'OBDT-WIKI-010': { classification: '⸿☩', status: '◫Q' }, // THE TITAN AND THE TYRANT
  'OBDT-WIKI-014': { classification: '⸿☩', status: '◫U' }, // Matter Examination (#005)
  'OBDT-WIKI-015': { classification: '⸿☩', status: '◫U' }, // 005 TESTLOG 1

  // Communications & Transcripts
  'OBDT-WIKI-007': { classification: '※', status: '◫S' }, // Declassified Transcriptions
  'OBDT-WIKI-018': { classification: '※', status: '◌Q✺' }, // Recording: Gap
};

export function enrichWikiEntryNotation(entry: DossierEntry): DossierEntry {
  const mapped = WIKI_NOTATION_MAP[entry.id];
  if (!mapped) {
    return entry;
  }
  return {
    ...entry,
    classification: entry.classification || mapped.classification,
    status: entry.status || mapped.status,
  };
}

export function buildSymbolKeyEntry(): DossierEntry {
  return {
    id: 'OBDT-REF-SYMBOLS',
    title: 'Symbol Key',
    source: 'LOCAL',
    clearance: 1,
    category: 'Prime//Omega Hub',
    timestamp: '[REDACTED]',
    authorNode: 'Ouroboros Database',
    summary:
      'Reference specification for the Ouroboros Database Unicode classification and status notation system modeled after Host (0S✺).',
    classification: '⌘',
    status: '0S',
    aliases: ['Notation Key', 'Unicode Key', 'Classification Key', 'Status Key'],
    originOrganization: 'Ouroboros Database',
    tags: ['reference', 'notation', 'symbols', 'classification', 'status'],
    media: [],
    relatedIds: ['OBDT-WIKI-013', 'OBDT-WIKI-012', 'OBDT-STU-001', 'OBDT-STU-002', 'OBDT-STU-003'],
    metadata: {
      Designation: 'OBDT-REF-SYMBOLS',
      'Notation Origin': 'Ħ-0 / 0S✺',
      'Grammar Structure': '[CLASS] · [EXISTENCE][STATE][MODIFIER]',
    },
    bodyMarkdown: [
      '## SYMBOL KEY — DATABASE NOTATION SPECIFICATION',
      '',
      '> **ARCHIVE DESIGNATION:** OBDT-REF-SYMBOLS',
      '> **CLASSIFICATION:** ⌘',
      '> **STATUS:** 0S',
      '> **CANON PRECEDENT:** [[Host]] (`0S✺`) · [[Spectors]] (`見`) · [[Identities]] (`⤫`) · [[Dementors]] (`🌢`)',
      '',
      'To preserve archive density and decouple record taxonomy from operator credentials, the Ouroboros Database encodes **CLASSIFICATION** and **STATUS** using compact Unicode glyph sequences derived from the notation established in [[Host]] (`Ħ-0`, status `0S✺`).',
      '',
      'Clearance tiers (`Visitor` through `Administrator`) are strictly separated under the **CLEARANCE** field and never appear inside **CLASSIFICATION** boxes.',
      '',
      '---',
      '',
      '## 1. CLASSIFICATION SYMBOLS',
      '',
      'A classification code consists of one primary glyph identifying record domain or lineage, optionally followed by a secondary qualifier with no spaces.',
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
      '| `⊘` | `U+2298` | **Access Restricted / Sealed** | Displayed when a record exceeds the active operator clearance (replaces both classification and status without exposing record text) |',
      '',
      '### Composite Classification Examples',
      '',
      '| Code | Reading | Example Record |',
      '| :---: | :--- | :--- |',
      '| `⸿` | Pure anomalous / extra-cyclic record | [[Host]] · [[Mythos Save 2 — Gate I: AWAKE]] · [[Dark-Scape]] |',
      '| `⸿◈` | Conceptual or omniversal anomalous entity | [[Glaciō Apollyōn]] · [[Homo sapien subterraneus]] |',
      '| `⸿⌖` | Manifested, mobile, or collapsed anomalous site | [[Biomechanias]] · [[Times Fallen: Heredia (2024)]] · [[Qxituan Mountains]] |',
      '| `⸿⌺` | Conceptual / metaphysical relic or system | [[F.P — Loose Severance & World\'s Fragment]] |',
      '| `⸿☩` | Realm-scale or archival anomalous incident | [[005 TESTLOG 1]] · [[1959-10-11]] · [[Incident Report: Jyorvn Cathedral Impact]] |',
      '| `⸿見` | Classified protocol producing Studio Executives | [[Project Spectator]] |',
      '',
      '---',
      '',
      '## 2. STATUS CODE GRAMMAR',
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
      '## 3. ARCHIVE READING EXAMPLES',
      '',
      '| Record | Class | Status | Decoded Reading |',
      '| :--- | :---: | :---: | :--- |',
      '| [[Host]] | `⸿` | `0S✺` | Extra-cyclic entity — Existent, Stable, Broadcast |',
      '| [[Spectors]] | `見` | `0S` | Studio Executive — Existent, Stable |',
      '| [[OFFLINE]] | `⌘` | `0S` | Category Hub — Existent, Stable |',
      '| [[Mythos Save 2 — Gate I: AWAKE]] | `⸿` | `0U⇄` | Recursive topology — Existent, Unstable, Displaced/Transit |',
      '| [[Zailoe Emergency Radio Broadcast]] | `※` | `1S✺` | Communication — Terminated signal, Verified/Stable, Broadcast |',
      '| [[Corrupted Record — FILE NOT FOUND]] | `※` | `◌Q†` | Communication — Missing/Corrupted, Quarantined, Loss |',
      '| [[Times Fallen: Heredia (2024)]] | `⸿⌖` | `1X` | Anomalous site — Collapsed branch, Critical/Hostile |',
      '| [[The Gray Room]] | `⸿` | `◌S` | Extra-cyclic threshold — Silent/Zero Telemetry, Stable |',
      '| [[B. D. Muse]] | `◈` | `0S⧖` | Entity dossier — Existent, Stable, Monitored |',
      '',
      '---',
      '',
      '## RELATED ARCHIVE RECORDS',
      '',
      '- [[Host]] — Origin of the `0S✺` status notation',
      '- [[☎]] · [[Studio Hub]] · [[Spectors]] · [[Identities]] · [[Dementors]]',
      '- [[Prime//Omega Hub]] · [[Incidents]] · [[Communications]]',
    ].join('\n'),
  };
}
