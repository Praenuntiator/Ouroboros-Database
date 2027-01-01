import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { OUROBOROS_CATEGORIES, parseMirahezeXml } from './mirahezeParser.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..', '..');
const xmlPath = path.join(rootDir, 'data', 'imports', 'miraheze-export.xml');

describe('parseMirahezeXml', () => {
  it('cleans OOC metadata, contributor names, tags, and structural formatting across all 20 pages', async () => {
    const xml = await fs.readFile(xmlPath, 'utf-8');
    const entries = parseMirahezeXml(xml);

    expect(entries).toHaveLength(23);
    const validCategories = new Set<string>(OUROBOROS_CATEGORIES);

    for (const entry of entries) {
      expect(validCategories.has(entry.category)).toBe(true);
      expect(entry.tags).not.toContain('miraheze');
      expect(entry.timestamp).toBe('[REDACTED]');
      expect(entry.authorNode).not.toMatch(/Praenuntiator|PhantoniumLuven|FousityMousity/i);
      expect(entry.bodyMarkdown).not.toMatch(
        /glacierthecat|adobe firefly|jormungandrprophet|User:PhantoniumLuven|old discord messages/i
      );
      expect(entry.bodyMarkdown).not.toMatch(/<\/?(?:center|div|big|span|p)\b/i);
      expect(entry.bodyMarkdown).not.toMatch(/^\{\|\s*class="wikitable"/m);
      expect(entry.bodyMarkdown).not.toMatch(/_{4,}|─{4,}|⎼{4,}/);
    }

    // Author node mappings
    const byTitle = new Map(entries.map((e) => [e.title, e]));
    expect(byTitle.get('1959-10-11')?.authorNode).toBe('FRACTURA TERMINAL');
    expect(byTitle.get('THE TITAN AND THE TYRANT')?.authorNode).toBe('FRACTURA TERMINAL');
    expect(byTitle.get('Homo sapien subterraneus')?.authorNode).toBe('FRACTURA TERMINAL');
    expect(byTitle.get('005 TESTLOG 1')?.authorNode).toBe('RSI ARCHIVE');
    expect(byTitle.get('Matter Examination (#005)')?.authorNode).toBe('RSI ARCHIVE');
    expect(byTitle.get('OFFLINE')?.authorNode).toBe('Ouroboros Database');

    // Matter Examination (#005) repairs truncated XML title and omits non-entity aliases
    const matter = byTitle.get('Matter Examination (#005)');
    expect(matter?.aliases).toBeUndefined();

    // OFFLINE keeps id='Ouroboros Database' and links only the 7 top-level hubs (no Uncategorized/Studio Hub/Prime//Omega Hub)
    const offline = byTitle.get('OFFLINE');
    expect(offline?.id).toBe('Ouroboros Database');
    expect(offline?.bodyMarkdown).toContain('[[Incidents]]');
    expect(offline?.bodyMarkdown).toContain('[[Communications]]');
    expect(offline?.bodyMarkdown).toContain('[[Particulars]]');
    expect(offline?.bodyMarkdown).not.toContain('[[Uncategorized]]');
    expect(offline?.bodyMarkdown).not.toContain('[[Studio Hub]]');
    expect(offline?.bodyMarkdown).not.toContain('[[Prime//Omega Hub]]');

    // Prime//Omega Hub is renamed to ALPHA//OMEGA under Locations and links derived Alpha:Daeya
    const alphaOmega = byTitle.get('ALPHA//OMEGA');
    expect(alphaOmega?.category).toBe('Locations');
    expect(alphaOmega?.bodyMarkdown).toContain('[[Alpha:Daeya]]');

    // Systems links Timeline Alpha, Daeya
    expect(byTitle.get('Systems')?.bodyMarkdown).toContain('## [[Timeline Alpha, Daeya]]');

    // 005 TESTLOG 1 renders a valid GFM 3-column table and collapsed header
    const testlog = byTitle.get('005 TESTLOG 1')!;
    expect(testlog.bodyMarkdown).toContain('## RIDGINITE SCIENTIFIC INSTITUTION');
    expect(testlog.bodyMarkdown).toContain('| Time | Examination | Result |');
    expect(testlog.bodyMarkdown).toContain('| --- | --- | --- |');
    expect(testlog.bodyMarkdown).toContain('| 3 Minutes |');
    expect(testlog.bodyMarkdown).toContain('| 11 Minutes |');

    // Host converts 2 <s>...</s> pairs into 4 ~~ markers
    const host = byTitle.get('Host')!;
    expect((host.bodyMarkdown.match(/~~/g) ?? []).length).toBe(4);
    expect(host.bodyMarkdown).toContain('~~Ħ-0.1~~');
    expect(host.bodyMarkdown).toContain('~~Ħ-0.2~~');

    // Homo sapien subterraneus converts 12 single-cell panels cleanly (no 1-col tables) and preserves bold+italic
    const hss = byTitle.get('Homo sapien subterraneus')!;
    expect(hss.bodyMarkdown).not.toContain('| --- |');
    expect(hss.bodyMarkdown).toContain('***(right) photograph of an ancient passage between subterranean systems***');
    expect(hss.bodyMarkdown).toContain('<sup>fractura</sup>');

    // Eternal Cycle preserves literal <<...>> and <ERROR! ...> and cleans wikilink label
    const eternal = byTitle.get('Eternal Cycle, Timeline Ω')!;
    expect(eternal.bodyMarkdown).toContain('[[Recording: Gap#ΩA|Recording: Gap #ΩA]]');
    expect(eternal.bodyMarkdown).toContain('<<Ouroboros Cycle Timeline Prime//Ouroboros Cycle Timeline Ω>>');
    expect(eternal.bodyMarkdown).toContain('<ERROR! UNKNOWN VALUE INPUTTED>');

    // Locations extracts inline Alpha: Daeya subsections into standalone Location dossiers
    const locations = byTitle.get('Locations')!;
    expect(locations.bodyMarkdown).not.toContain('## Alpha: Daeya');
    expect(locations.bodyMarkdown).not.toContain('Writa Beroff');
    expect(locations.bodyMarkdown).not.toContain('Qxituan Mountains');

    const zailoeRegion = byTitle.get('Zailoe Region')!;
    const arbanell = byTitle.get('Arbanell')!;
    const qxituan = byTitle.get('Qxituan Mountains')!;
    expect(zailoeRegion?.category).toBe('Locations');
    expect(arbanell?.category).toBe('Locations');
    expect(qxituan?.category).toBe('Locations');
    expect(arbanell.bodyMarkdown).toContain('[EXTERNAL LINK REDACTED]');
    expect(arbanell.bodyMarkdown).not.toContain('against website guidelines');
    expect(qxituan.bodyMarkdown).toContain('Megru');
    expect(qxituan.bodyMarkdown).toContain('Yotema');

    // Timeline Alpha scrubs parenthetical @-mention and real-world franchise comparison
    const timeline = byTitle.get('Timeline Alpha, Daeya')!;
    expect(timeline.bodyMarkdown).not.toMatch(/\(\s*@[^)]+\)/);
    expect(timeline.bodyMarkdown).not.toMatch(/SCP Foundation|Umbrella Corporation/i);
    expect(timeline.bodyMarkdown).toContain('Founded by the Costava family.');

    // Znac strips Credits + Culzeniatempicon.webp, fixes captions/alts, preserves lore Culzveinia, normalizes lists & fullwidth headings
    const znac = byTitle.get('Znac')!;
    expect(znac.wikiFiles).not.toContain('Culzeniatempicon.webp');
    expect(znac.bodyMarkdown).not.toContain('Culzeniatempicon.webp');
    expect(znac.bodyMarkdown).toContain('Culzveinia');
    expect(znac.bodyMarkdown).not.toMatch(/=== Credits ===/i);
    expect(znac.bodyMarkdown).toContain('**Named** / **Embracer**');
    expect(znac.bodyMarkdown).toContain('![Znac Category Trio](/api/media/Znac_CategoryTrio_Media.png)');
    expect((znac.bodyMarkdown.match(/!\[Znac:Simulation\]/g) ?? []).length).toBe(3);
    expect(znac.bodyMarkdown).not.toContain('![Znac:Manipulation](/api/media/Znac_Simulation_Icon.png)');
    expect(znac.bodyMarkdown).toContain('/api/media/Znac_Acuterejviscera_Icon.png.png');
    expect(znac.bodyMarkdown).toContain('## OVERVIEW');
    expect(znac.bodyMarkdown).toContain('## ATTACHED DOCUMENT');
    expect(znac.bodyMarkdown).toContain('### Power of Evolution');
    expect(znac.bodyMarkdown).toContain('- Augmentation, either Transformative class or Amplification class.');
    expect(znac.bodyMarkdown).toContain('  - Transformative: Contort/Shift most structures');
    expect(znac.bodyMarkdown).toContain('<sub>(Kill on Sight)</sub>');
    expect(znac.bodyMarkdown).toContain('<small>');
    expect(znac.bodyMarkdown).not.toContain('****');
  });

  it('converts multi-column wikitables, preserves leading pipes outside tables, and uses deterministic IDs', () => {
    const syntheticXml = `
      <mediawiki>
        <page>
          <title>Synthetic Table Test</title>
          <ns>0</ns>
          <revision>
            <text xml:space="preserve">{| class="wikitable"
! Code !! Name
|-
| A-1 || Subject Alpha
|-
| B-2 || [[OFFLINE|Main Hub]]
|}

||INNER_OUROBOROS: secret line ||
| standalone pipe line</text>
          </revision>
        </page>
      </mediawiki>
    `;

    const first = parseMirahezeXml(syntheticXml);
    const second = parseMirahezeXml(syntheticXml);
    expect(first).toHaveLength(1);
    expect(first[0].id).toBe(second[0].id);
    expect(first[0].id).toMatch(/^OBDT-WIKI-[0-9A-F]{8}$/);
    expect(first[0].bodyMarkdown).toContain('| Code | Name |');
    expect(first[0].bodyMarkdown).toContain('| --- | --- |');
    expect(first[0].bodyMarkdown).toContain('| A-1 | Subject Alpha |');
    expect(first[0].bodyMarkdown).toContain('| B-2 | [[OFFLINE\\|Main Hub]] |');
    expect(first[0].bodyMarkdown).toContain('||INNER_OUROBOROS: secret line ||');
    expect(first[0].bodyMarkdown).toContain('| standalone pipe line');
  });

  it('handles nested File embeds, wikitable attributes/breaks/nesting/trailing text, <big> edge cases, italic BOL, spoiler pipes, underscore overrides, and linear runtime', async () => {
    const wrapPage = (title: string, text: string) =>
      `<mediawiki><page><title>${title}</title><ns>0</ns><id>77</id><revision><text xml:space="preserve"><![CDATA[${text}]]></text></revision></page></mediawiki>`;

    // Nested File embeds with brackets, newlines, and wikilinks (including quadruple brackets)
    const embedEntry = parseMirahezeXml(
      wrapPage(
        'Embed Edge',
        [
          '[[File:a b.png|thumb|alt=x|cap [with] bracket\nnewline]]',
          '[[File:a b.png|thumb|See [[Znac]] for info]]',
          '[[File:a b.png|thumb|See [[Znac|The Znac]]]]',
          '[[File:Znac_Simulation_Icon.png|125px|left|Znac:Manipulation]]',
          '[[File:x.png|thumb|cap [note]]]',
        ].join('\n')
      )
    )[0];
    expect(embedEntry.bodyMarkdown).toContain('![cap (with) bracket newline](/api/media/a_b.png)');
    expect(embedEntry.bodyMarkdown).toContain('![See Znac for info](/api/media/a_b.png)');
    expect(embedEntry.bodyMarkdown).toContain('![See The Znac](/api/media/a_b.png)');
    expect(embedEntry.bodyMarkdown).toContain('![Znac:Simulation](/api/media/Znac_Simulation_Icon.png)');
    expect(embedEntry.bodyMarkdown).toContain('![cap (note)](/api/media/x.png)');

    // Wikitable <br>, styled headers/cells, single-cell style prefix, nested table, trailing |}, and INNER_OUROBOROS ||
    const tableEntry = parseMirahezeXml(
      wrapPage(
        'Table Edge',
        [
          '{| class="wikitable"',
          '! style="text-align:left" | H1 !! style="color:red" | H2',
          '|-',
          '| L1<br>L2 || style="width:50%" | C2',
          '|}',
          '',
          '{| class="wikitable"',
          '| style="color:red" | \'\'\'Hello\'\'\'',
          '|}',
          '',
          '{| class="wikitable"',
          '! Outer H1 !! Outer H2',
          '|-',
          '| Outer cell',
          '{| class="wikitable"',
          '| Inner 1 || [[OFFLINE|Inner 2]]',
          '|}',
          '|| Outer cell 2',
          '|}',
          '',
          '{| class="wikitable"',
          '| A || B',
          '|} trailing text after close',
          'Next paragraph',
          '',
          '{| class="wikitable"',
          '| ||INNER_OUROBOROS: hidden || value|| || visible',
          '|}',
        ].join('\n')
      )
    )[0];
    expect(tableEntry.bodyMarkdown).toContain('| H1 | H2 |');
    expect(tableEntry.bodyMarkdown).toContain('| L1 L2 | C2 |');
    expect(tableEntry.bodyMarkdown).not.toContain('style="text-align:left"');
    expect(tableEntry.bodyMarkdown).toContain('> **Hello**');
    expect(tableEntry.bodyMarkdown).toContain('| Outer H1 | Outer H2 |');
    expect(tableEntry.bodyMarkdown).toContain('| Outer cell Inner 1 / [[OFFLINE\\|Inner 2]] | Outer cell 2 |');
    expect(tableEntry.bodyMarkdown).not.toContain('{|');
    expect(tableEntry.bodyMarkdown).toContain('| A | B |');
    expect(tableEntry.bodyMarkdown).toContain('trailing text after close');
    expect(tableEntry.bodyMarkdown).toContain('Next paragraph');
    expect(tableEntry.bodyMarkdown).toContain('| \\|\\|INNER_OUROBOROS: hidden \\|\\| value\\|\\| | visible |');

    // <big> edge cases, *italic line*, NBSP-only bold vs adjacent **a** **b**
    const inlineEntry = parseMirahezeXml(
      wrapPage(
        'Inline Edge',
        [
          '<big>**one** and **two**</big>',
          "<big>'''a''' '''b'''</big>",
          '<big><big>double</big></big>',
          '*italic line*',
          '*Augmentation, list item',
          "**a** **b**",
          "'''\u00a0 \u00a0'''",
        ].join('\n')
      )
    )[0];
    expect(inlineEntry.bodyMarkdown).not.toContain('****');
    expect(inlineEntry.bodyMarkdown).not.toMatch(/<\/?big>/i);
    expect(inlineEntry.bodyMarkdown).toContain('**one** and **two**');
    expect(inlineEntry.bodyMarkdown).toContain('**a** **b**');
    expect(inlineEntry.bodyMarkdown).toContain('**double**');
    expect(inlineEntry.bodyMarkdown).toContain('*italic line*');
    expect(inlineEntry.bodyMarkdown).toContain('- Augmentation, list item');
    expect(inlineEntry.bodyMarkdown).not.toMatch(/(?:^|\s)\*\*[\s\u00a0]+\*\*(?:$|\s)/m);

    // Zero NBSP-only bold on live Homo sapien subterraneus
    const xml = await fs.readFile(xmlPath, 'utf-8');
    const hss = parseMirahezeXml(xml).find((e) => e.title === 'Homo sapien subterraneus')!;
    expect(hss.bodyMarkdown).not.toMatch(/(?:^|\s)\*\*[\s\u00a0]+\*\*(?:$|\s)/m);

    // Linear O(n) runtime (< 250ms) on pathological unclosed tokens
    for (const [label, payload] of [
      ['unclosed File', '[[File:x.png|'.repeat(10000)],
      ['unclosed strike', '<s>'.repeat(10000) + 'end'],
      ['unclosed big', '<big>'.repeat(10000) + 'end'],
    ] as const) {
      const start = performance.now();
      parseMirahezeXml(wrapPage(`Perf ${label}`, payload));
      const elapsed = performance.now() - start;
      expect(elapsed, `${label} took ${elapsed.toFixed(1)}ms`).toBeLessThan(250);
    }
  });
});
