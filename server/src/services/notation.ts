import type { DossierEntry } from '../types.js';

/**
 * Canonical Ouroboros Database Unicode notation system.
 * Derived from Host (`Ħ-0` / `0S✺`) and The Studio class glyphs (`見`, `⤫`, `🌢`).
 *
 * Designations follow a non-linear, rhizomatic `X-Y` structure:
 *  - `X` is the record's primary classification glyph.
 *  - `Y` is a globally unique, single Unicode sigil specific to that file's
 *    identity, function, or anomaly (never sequential numbering).
 * Clearances are strictly decoupled from designations and classification boxes.
 */
const WIKI_NOTATION_MAP: Record<
  string,
  {
    id?: string;
    classification: string;
    status: string;
    isHub?: boolean;
    parentHubId?: string;
    timelineGroup?: string;
  }
> = {
  // Hubs & Root Index
  'Ouroboros Database': { classification: '⌘', status: '0S', isHub: true },
  'OBDT-WIKI-020': { id: '⌘-Ϙ', classification: '⌘', status: '0S', isHub: true, parentHubId: 'Ouroboros Database' }, // Entities
  'OBDT-WIKI-021': { id: '⌘-⛉', classification: '⌘', status: '0S', isHub: true, parentHubId: 'Ouroboros Database' }, // Factions
  'OBDT-WIKI-022': { id: '⌘-⛋', classification: '⌘', status: '0S', isHub: true, parentHubId: 'Ouroboros Database' }, // Locations
  'OBDT-WIKI-024': { id: '⌘-⏢', classification: '⌘', status: '0S' }, // Folded into The Studio
  'OBDT-WIKI-025': {
    id: '⌘-Ϡ',
    classification: '⌘',
    status: '0S',
    isHub: true,
    parentHubId: '⌘-⛋',
    timelineGroup: 'ALPHA//OMEGA',
  }, // ALPHA//OMEGA (sub-hub of Locations)
  'OBDT-WIKI-030': { id: '⌘-⍌', classification: '⌘', status: '0S', isHub: true, parentHubId: 'Ouroboros Database' }, // Systems

  // Studio Canon (Host explicitly defines `0S✺` in its body text)
  'OBDT-WIKI-013': { id: '⸿-Ħ', classification: '⸿', status: '0S✺', parentHubId: '⸿-⏣', timelineGroup: 'Extra-Cyclic & Inter-Cyclic' }, // Host (Ħ-0)
  'OBDT-WIKI-012': { id: '⸿-☎', classification: '⸿', status: '0S✺', parentHubId: '⸿-⏣', timelineGroup: 'Extra-Cyclic & Inter-Cyclic' }, // ☎

  // ALPHA//OMEGA & Cosmology
  'OBDT-WIKI-017': { id: '⸿-Ω', classification: '⸿', status: '0U⇄', parentHubId: '⌘-Ϡ', timelineGroup: 'ALPHA//OMEGA' }, // Eternal Cycle, Timeline Ω
  'OBDT-WIKI-016': { id: '⸿-⚸', classification: '⸿◈', status: '0S⧖', parentHubId: '⌘-⍄', timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya' }, // Homo sapien subterraneus
  'OBDT-WIKI-006': { id: '⸿-⍟', classification: '⸿⌖', status: '◌S⧖', timelineGroup: 'Extra-Cyclic & Inter-Cyclic' }, // Nexus.021

  // Restricted Incidents & Logs
  'OBDT-WIKI-009': { id: '⸿-⍙', classification: '⸿☩', status: '◫X', parentHubId: '⌘-⍡', timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya' }, // 1959-10-11
  'OBDT-WIKI-010': { id: '⸿-⚨', classification: '⸿☩', status: '◫Q', parentHubId: '⌘-⍡', timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya' }, // THE TITAN AND THE TYRANT
  'OBDT-WIKI-014': { id: '⸿-⌸', classification: '⸿☩', status: '◫U', parentHubId: '⌘-⍡', timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya' }, // Matter Examination (#005)
  'OBDT-WIKI-015': { id: '⸿-⌹', classification: '⸿☩', status: '◫U', parentHubId: '⌘-⍡', timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya' }, // 005 TESTLOG 1

  // Systems & Regional Reference
  'OBDT-WIKI-029': { id: '⌺-⚚', classification: '⌺', status: '0S', timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya' }, // Znac
  'OBDT-WIKI-033': { id: '⌖-⟠', classification: '⌖', status: '0S', parentHubId: '⌘-⌱', timelineGroup: 'ALPHA//OMEGA · Alpha:Daeya' }, // Timeline Alpha, Daeya

  // Communications & Transcripts
  'OBDT-WIKI-007': { id: '※-§', classification: '※', status: '◫S', parentHubId: '⌘-⍭', timelineGroup: 'Extra-Cyclic & Inter-Cyclic' }, // Declassified Transcriptions
  'OBDT-WIKI-018': { id: '※-⏦', classification: '※', status: '◌Q✺', parentHubId: '⌘-⍭', timelineGroup: 'Extra-Cyclic & Inter-Cyclic' }, // Recording: Gap

  // Extracted Locations inline sub-files -> Alpha:Daeya sub-hub (⌘-⏀)
  'OBDT-WIKI-LOC-ZAILOE': { id: '⌖-⧇', classification: '⌖', status: '0S', parentHubId: '⌘-⏀', timelineGroup: 'ALPHA//OMEGA' }, // Zailoe Region
  'OBDT-WIKI-LOC-ARBANELL': { id: '⌖-⧈', classification: '⌖', status: '◫Q', parentHubId: '⌘-⏀', timelineGroup: 'ALPHA//OMEGA' }, // Arbanell
  'OBDT-WIKI-LOC-QXITUAN': { id: '⸿-⍋', classification: '⸿⌖', status: '0S▲⇄', parentHubId: '⌘-⏀', timelineGroup: 'ALPHA//OMEGA' }, // Qxituan Mountains
};

export function enrichWikiEntryNotation(entry: DossierEntry): DossierEntry {
  const mapped = WIKI_NOTATION_MAP[entry.id];
  if (!mapped) {
    return entry;
  }
  return {
    ...entry,
    id: mapped.id ?? entry.id,
    classification: entry.classification || mapped.classification,
    status: entry.status || mapped.status,
    ...(mapped.isHub ? { isHub: true } : {}),
    ...(mapped.parentHubId ? { parentHubId: mapped.parentHubId } : {}),
    ...(mapped.timelineGroup ? { timelineGroup: mapped.timelineGroup } : {}),
  };
}

export function buildSymbolKeyEntry(): DossierEntry {
  return {
    id: '⌘-⍠',
    title: 'Symbol Key',
    source: 'LOCAL',
    clearance: 1,
    category: 'Systems',
    timelineGroup: 'Extra-Cyclic & Inter-Cyclic',
    timestamp: '[REDACTED]',
    authorNode: 'Ouroboros Database',
    summary: 'Unicode designation, classification, and status symbol key.',
    classification: '⌘',
    status: '0S',
    originOrganization: 'Ouroboros Database',
    tags: ['reference', 'notation', 'symbols', 'designations', 'classification', 'status'],
    media: [],
    relatedIds: [],
    metadata: {
      Designation: '⌘-⍠',
    },
    bodyMarkdown: [
      '## 1. RHIZOMATIC DESIGNATION FORMAT (`X-Y`)',
      '',
      '| Record | Designation |',
      '| :--- | :---: |',
      '| [[Host]] | `⸿-Ħ` |',
      '| [[☎]] | `⸿-☎` |',
      '| [[Eternal Cycle, Timeline Ω]] | `⸿-Ω` |',
      '| [[Spectors]] | `見-Ꙩ` |',
      '| [[Dementors]] | `🌢-Ꙭ` |',
      '| [[Mythos Save 1 — Layers I & II]] | `⸿-子` |',
      '| [[Mythos Save 2 — Gate I: AWAKE]] | `⸿-丑` |',
      '| [[Ridginite Scientific Institution]] | `⬢-⏂` |',
      '| [[Fractura Foundation]] | `⬢-⛊` |',
      '| [[Titan Military and Defence Co.]] | `⬢-⛨` |',
      '| [[Artificial Mutation Plant (AMP)]] | `⬢-⍾` |',
      '| [[Recording: Gap]] | `※-⏦` |',
      '| [[Fractura Global Hijack Broadcast — The Sierpinski Ultimatum]] | `※-⟁` |',
      '| [[Corrupted Record — FILE NOT FOUND]] | `⸿-⍰` |',
      '| [[Znac]] | `⌺-⚚` |',
      '| [[TMDC Tower]] | `⌖-⌂` |',
      '| [[B. D. Muse]] | `◈-⊞` |',
      '| [[Glaciō Apollyōn]] | `⸿-❉` |',
      '| [[Kira]] | `◈-≏` |',
      '| [[Particulars]] | `⌘-⎙` |',
      '| [[Symbol Key]] | `⌘-⍠` |',
      '',
      '## 2. CLASSIFICATION & `X` PREFIX SYMBOLS',
      '',
      '| Symbol | Code Point | Classification Meaning |',
      '| :---: | :--- | :--- |',
      '| `⸿` | `U+2E3F` | **Anomalous / Extra-Cyclic** |',
      '| `◈` | `U+25C8` | **Entity / Anomalous Subject** |',
      '| `◇` | `U+25C7` | **Baseline / Civil Record** |',
      '| `⬢` | `U+2B22` | **Organization / Faction** |',
      '| `⌖` | `U+2316` | **Geographic / Site Survey** |',
      '| `⌺` | `U+233A` | **System / Particular Item** |',
      '| `☩` | `U+2629` | **Incident / Breach Log** |',
      '| `⌘` | `U+2318` | **Index / Category Hub** |',
      '| `※` | `U+203B` | **Communication / Intercept** |',
      '| `見` | `U+FA0A` | **Studio Executive** |',
      '| `⤫` | `U+292B` | **Studio Operative** |',
      '| `🌢` | `U+1F322` | **Studio Inhabitant** |',
      '| `⊘` | `U+2298` | **Access Restricted / Sealed** |',
      '',
      '### Composite Classifications',
      '',
      '| Code | Reading |',
      '| :---: | :--- |',
      '| `⸿` | Pure anomalous / extra-cyclic record |',
      '| `⸿◈` | Conceptual or omniversal anomalous entity |',
      '| `⸿⌖` | Manifested, mobile, or collapsed anomalous site |',
      '| `⸿⌺` | Conceptual / metaphysical relic or system |',
      '| `⸿☩` | Realm-scale or archival anomalous incident |',
      '| `⸿見` | Classified protocol producing Studio Executives |',
      '',
      '## 3. STATUS CODE GRAMMAR',
      '',
      '### Slot 1 — Existence / Presence',
      '',
      '| Symbol | Meaning |',
      '| :---: | :--- |',
      '| `0` | **Existent** |',
      '| `1` | **Non-Existent / Terminated** |',
      '| `◌` | **Missing / Silent / Unknown** |',
      '| `◫` | **Archived / Sealed** |',
      '',
      '### Slot 2 — Stability / Operational State',
      '',
      '| Symbol | Meaning |',
      '| :---: | :--- |',
      '| `S` | **Stable / Active** |',
      '| `U` | **Unstable / Volatile / Contested** |',
      '| `D` | **Degraded / Impaired** |',
      '| `Q` | **Quarantined / Restricted / Detained** |',
      '| `X` | **Breached / Critical / Hostile** |',
      '',
      '### Slot 3 — Condition & Vector Modifiers',
      '',
      '| Symbol | Meaning |',
      '| :---: | :--- |',
      '| `✺` | **Broadcast / Signal** |',
      '| `▲` | **Alert / Hazard / Escalation** |',
      '| `⧖` | **Monitored / Pending** |',
      '| `†` | **Fatality / Loss / Disputed** |',
      '| `⇄` | **Mobile / Displaced / Transit** |',
      '| `⊘` | **Access Restricted** |',
    ].join('\n'),
  };
}
