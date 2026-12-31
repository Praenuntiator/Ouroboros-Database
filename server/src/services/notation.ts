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
    summary:
      'Reference specification for the Ouroboros Database rhizomatic X-Y sigil designations, Unicode classifications, and Host-style status codes.',
    classification: '⌘',
    status: '0S',
    originOrganization: 'Ouroboros Database',
    tags: ['reference', 'notation', 'symbols', 'designations', 'rhizomatic', 'classification', 'status'],
    media: [],
    relatedIds: ['⸿-Ħ', '⸿-☎', '見-Ꙩ', '⤫-⍁', '🌢-Ꙭ'],
    metadata: {
      Designation: '⌘-⍠',
    },
    bodyMarkdown: [
      '## SYMBOL KEY — DATABASE NOTATION SPECIFICATION',
      '',
      '> **ARCHIVE DESIGNATION:** ⌘-⍠',
      '> **CLASSIFICATION:** ⌘',
      '> **STATUS:** 0S',
      '> **INDEXING MODEL:** Rhizomatic (non-linear; zero sequential numbering)',
      '> **CANON PRECEDENT:** [[Host]] (`0S✺`) · [[Spectors]] (`見`) · [[Identities]] (`⤫`) · [[Dementors]] (`🌢`)',
      '',
      'Records within the Ouroboros Database are not ordered sequentially. Instead, the archive operates as a **rhizomatic network**: every dossier is addressed through a **unique file-specific sigil** (`Y`) paired with its domain class glyph (`X`), while **CLASSIFICATION** and **STATUS** follow the compact notation introduced in [[Host]] (`Ħ-0`, status `0S✺`).',
      '',
      'Clearance tiers (`Visitor` through `Administrator`) are strictly separated under the **CLEARANCE** field and never appear inside **DESIGNATION** or **CLASSIFICATION** boxes.',
      '',
      '---',
      '',
      '## 1. RHIZOMATIC DESIGNATION FORMAT (`X-Y`)',
      '',
      'Every indexed archive record carries a globally unique, non-sequential glyph designation:',
      '',
      '`X` **-** `Y`',
      '',
      '- **`X` (Domain / Class Prefix Glyph):** The primary single glyph from the record\'s classification (table below). Groups nodes by archival nature without imposing rank or chronological sequence.',
      '- **`Y` (Unique File Sigil):** A single monochrome Unicode glyph assigned exclusively to that individual file—no two records anywhere in the Database share the same `Y` sigil, and no sigil encodes numeric order. Each glyph reflects a defining motif, lineage, artifact, or anomaly of the described file.',
      '- Reserved class glyphs (`⸿`, `◈`, `◇`, `⬢`, `⌖`, `⌺`, `☩`, `⌘`, `※`, `見`, `⤫`, `🌢`, `⊘`) and status grammar symbols (`0`, `1`, `◌`, `◫`, `S`, `U`, `D`, `Q`, `X`, `✺`, `▲`, `⧖`, `†`, `⇄`) are excluded from the `Y` sigil space so designations never collide with taxonomy or status codes.',
      '- The root terminal page (`OFFLINE`) retains its node identifier `Ouroboros Database`.',
      '',
      '### Illustrative Sigil Assignments (`Y`)',
      '',
      '| Record | Designation | Sigil Rationale |',
      '| :--- | :---: | :--- |',
      '| [[Host]] | `⸿-Ħ` | Canon entity glyph `Ħ` (`Ħ-0`) |',
      '| [[☎]] | `⸿-☎` | Canon Studio terminal symbol |',
      '| [[Eternal Cycle, Timeline Ω]] | `⸿-Ω` | Omega cycle marker |',
      '| [[Spectors]] | `見-Ꙩ` | Monocular eye — *Observancy* |',
      '| [[Dementors]] | `🌢-Ꙭ` | Multi-eyed hivemind surveillance |',
      '| [[Mythos Save 1 — Layers I & II]] | `⸿-子` | Earthly Branch `子` (Layer I) |',
      '| [[Mythos Save 2 — Gate I: AWAKE]] | `⸿-丑` | Paired Earthly Branch `丑` |',
      '| [[Ridginite Scientific Institution]] | `⬢-⏂` | Laboratory distillation vessel |',
      '| [[Fractura Foundation]] | `⬢-⛊` | Shielded subterranean prism |',
      '| [[Titan Military and Defence Co.]] | `⬢-⛨` | Private defense crest |',
      '| [[Artificial Mutation Plant (AMP)]] | `⬢-⍾` | Bio-containment alert bell |',
      '| [[Recording: Gap]] | `※-⏦` | Broken waveform gap |',
      '| [[Fractura Global Hijack Broadcast — The Sierpinski Ultimatum]] | `※-⟁` | Sierpinski fractal geometry |',
      '| [[Ouroboros Database — Original Soundtrack Archive]] | `※-♫` | Acoustic archive notation |',
      '| [[Corrupted Record — FILE NOT FOUND]] | `⸿-⍰` | Unresolved error marker |',
      '| [[Znac]] | `⌺-⚚` | Adaptive evolution emblem |',
      '| [[TMDC Tower]] | `⌖-⌂` | Structural headquarters |',
      '| [[B. D. Muse]] | `◈-⊞` | Wireframe / Thema lattice |',
      '| [[Glaciō Apollyōn]] | `⸿-❉` | Concept of Blizzard crystal |',
      '| [[Kira]] | `◈-≏` | Balanced equivalence — former legal counsel |',
      '| [[Particulars]] | `⌘-⎙` | Archival item inventory tray |',
      '| [[Symbol Key]] | `⌘-⍠` | Notation key matrix |',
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
      '| `⌺` | `U+233A` | **System / Particular Item** | Power systems, weapons, armor, relics, technology frameworks, and equipment manifests |',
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
      '| `⸿` | Pure anomalous / extra-cyclic record | [[Host]] (`⸿-Ħ`) · [[Mythos Save 2 — Gate I: AWAKE]] (`⸿-丑`) · [[Dark-Scape]] (`⸿-◪`) |',
      '| `⸿◈` | Conceptual or omniversal anomalous entity | [[Glaciō Apollyōn]] (`⸿-❉`) · [[Homo sapien subterraneus]] (`⸿-⚸`) |',
      '| `⸿⌖` | Manifested, mobile, or collapsed anomalous site | [[Biomechanias]] (`⸿-⌬`) · [[Times Fallen: Heredia (2024)]] (`⸿-⧓`) · [[Qxituan Mountains]] (`⸿-⍋`) |',
      '| `⸿⌺` | Conceptual / metaphysical relic or system | [[F.P — Loose Severance & World\'s Fragment]] (`⸿-⟐`) |',
      '| `⸿☩` | Realm-scale or archival anomalous incident | [[005 TESTLOG 1]] (`⸿-⌹`) · [[1959-10-11]] (`⸿-⍙`) · [[Incident Report: Jyorvn Cathedral Impact]] (`⸿-♱`) |',
      '| `⸿見` | Classified protocol producing Studio Executives | [[Project Spectator]] (`⸿-Ꙫ`) |',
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
      '| [[Host]] | `⸿-Ħ` | `⸿` | `0S✺` | Extra-cyclic entity — Existent, Stable, Broadcast |',
      '| [[Spectors]] | `見-Ꙩ` | `見` | `0S` | Studio Executive — Existent, Stable |',
      '| [[Fractura Foundation]] | `⬢-⛊` | `⬢` | `0S` | Organization — Existent, Stable |',
      '| [[TMDC Tower]] | `⌖-⌂` | `⌖` | `0S` | Geographic site — Existent, Stable |',
      '| [[Symbol Key]] | `⌘-⍠` | `⌘` | `0S` | Index / Reference dossier — Existent, Stable |',
      '| [[Mythos Save 2 — Gate I: AWAKE]] | `⸿-丑` | `⸿` | `0U⇄` | Recursive topology — Existent, Unstable, Displaced/Transit |',
      '| [[Zailoe Emergency Radio Broadcast]] | `※-☈` | `※` | `1S✺` | Communication — Terminated signal, Verified/Stable, Broadcast |',
      '| [[Corrupted Record — FILE NOT FOUND]] | `⸿-⍰` | `⸿※` | `◌Q†` | Communication — Missing/Corrupted, Quarantined, Loss |',
      '| [[B. D. Muse]] | `◈-⊞` | `◈` | `0S` | Anomalous entity — Existent, Stable |',
      '| [[Krate Altmen]] | `◇-☐` | `◇` | `◌S⇄` | Baseline record — Missing/Displaced |',
      '| [[OFFLINE]] | `Ouroboros Database` | `⌘` | `0S` | Root Terminal Hub — Existent, Stable |',
      '',
      '---',
      '',
      '## RELATED ARCHIVE RECORDS',
      '',
      '- [[Host]] (`⸿-Ħ`) — Origin of the `0S✺` status notation',
      '- [[☎]] (`⸿-☎`) · [[The Studio]] (`⸿-⏣`) · [[Spectors]] (`見-Ꙩ`) · [[Identities]] (`⤫-⍁`) · [[Dementors]] (`🌢-Ꙭ`)',
      '- [[ALPHA//OMEGA]] (`⌘-Ϡ`) · [[Incidents]] (`⌘-☡`) · [[Communications]] (`⌘-⟿`)',
    ].join('\n'),
  };
}
