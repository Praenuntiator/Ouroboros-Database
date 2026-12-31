export const DEFAULT_AUTHOR_NODE = 'Ouroboros Database';

export const AUTHOR_NODE_OVERRIDES: Record<string, string> = {
  '1959-10-11': 'FRACTURA TERMINAL',
  'THE TITAN AND THE TYRANT': 'FRACTURA TERMINAL',
  'Homo sapien subterraneus': 'FRACTURA TERMINAL',
  '005 TESTLOG 1': 'RSI ARCHIVE',
  'Matter Examination (': 'RSI ARCHIVE',
};

export const TITLE_OVERRIDES: Record<string, string> = {
  'Matter Examination (': 'Matter Examination (#005)',
};

export const ALIAS_OVERRIDES: Record<string, string[]> = {};

export function resolveDisplayTitle(rawTitle: string): string {
  return Object.hasOwn(TITLE_OVERRIDES, rawTitle)
    ? TITLE_OVERRIDES[rawTitle]
    : rawTitle;
}

export const FULL_MARKDOWN_OVERRIDES: Record<string, string> = {
  Entities:
    '## ENTITIES ARCHIVE\n\nIndexed personnel dossiers, anomalous subjects, and biological survey records collected by the Ouroboros Database.\n\n## Sub-Hubs\n\n[[Divergent & External Entities]]\n\n*Select a file below to inspect its contents.*',
};

const FILE_DEFAULT_CAPTIONS: Record<string, string> = {
  'Znac_CategoryTrio_Media.png': 'Znac Category Trio',
};

const FILE_CAPTION_OVERRIDES: Record<string, { matchCaption: string; replacement: string }> = {
  'Znac_Simulation_Icon.png': {
    matchCaption: 'Znac:Manipulation',
    replacement: 'Znac:Simulation',
  },
};

const TESTLOG_005_TABLE = [
  '| Time | Examination | Result |',
  '| --- | --- | --- |',
  '| 3 Minutes | #5 consumes the nutrients & absorbs the water within the vat. | Subject #5 increases in size. No other notable changes. |',
  '| 7 Minutes | #5 reaches a maximum saturation level. Subject is seen struggling to reach the surface. | Subject #5 begins to undergo complete mitosis in an attempt to float to the surface. Subject becomes reluctant to absorb nutrients inside the vat. |',
  '| 11 Minutes | #5 stops consuming nutrients. | Subject #5 is rendered comatose. An incomplete clone of the subject within a foetus form, hereby designated as Subject #5A, was created. 5A seems to reside in a vegatative state. |',
].join('\n');

export function resolveAuthorNode(title: string): string {
  return Object.hasOwn(AUTHOR_NODE_OVERRIDES, title)
    ? AUTHOR_NODE_OVERRIDES[title]
    : DEFAULT_AUTHOR_NODE;
}

export function resolveAliases(title: string): string[] | undefined {
  if (!Object.hasOwn(ALIAS_OVERRIDES, title)) return undefined;
  return [...ALIAS_OVERRIDES[title]];
}

export function resolveFileCaption(
  fileName: string,
  caption: string | undefined,
  altText: string | undefined
): string {
  const normalizedFile = fileName.trim().replace(/\s+/g, '_');
  if (Object.hasOwn(FILE_CAPTION_OVERRIDES, normalizedFile)) {
    const override = FILE_CAPTION_OVERRIDES[normalizedFile];
    if (caption?.trim() === override.matchCaption) {
      return override.replacement;
    }
  }
  if (caption && caption.trim().length > 0) {
    return caption.trim();
  }
  if (Object.hasOwn(FILE_DEFAULT_CAPTIONS, normalizedFile)) {
    return FILE_DEFAULT_CAPTIONS[normalizedFile];
  }
  if (altText && altText.trim().length > 0) {
    return altText.trim().replace(/\bpouring smth into\b/gi, 'pouring something into');
  }
  return fileName;
}

/**
 * Applies page-specific OOC scrubbing, attribution removal, and structural fixes
 * BEFORE wiki file extraction and generic wikitext-to-Markdown conversion.
 */
export function applyPreScrub(title: string, wikitext: string): string {
  let out = wikitext.replace(/\r\n/g, '\n');

  if (title === 'OFFLINE') {
    out = out.replace(
      /^[ \t]*===+\s*(?:''')?\[\[Uncategorized\]\](?:''')?\s*===+[ \t]*$/gim,
      '### [[Incidents]]\n\n### [[Communications]]'
    );
    out = out.replace(
      /^[ \t]*===+\s*(?:''')?\[\[Studio Hub\]\](?:''')?\s*===+[ \t]*\n?/gim,
      ''
    );
    if (!/\[\[Particulars\]\]/i.test(out)) {
      out = out.replace(
        /^([ \t]*===+\s*(?:''')?\[\[Systems\]\](?:''')?\s*===+[ \t]*)$/im,
        '$1\n\n### [[Particulars]]'
      );
    }
    return out;
  }

  if (title === 'Systems') {
    out = out.replace(
      /^[ \t]*==\s*Timeline Alpha,\s*Daeya:\s*==[ \t]*$/gim,
      '== [[Timeline Alpha, Daeya]] =='
    );
    return out;
  }

  if (title === '005 TESTLOG 1') {
    // Collapse stacked RSI institution header
    out = out.replace(
      /^RIDGENITE\nSCIENTIFIC\nINSTITUTION$/m,
      '## RIDGENITE SCIENTIFIC INSTITUTION'
    );
    // Remove OOC author line
    out = out.replace(/^[ \t]*Made by glacierthecat[ \t]*\n?/gim, '');
    // Convert stacked 3-column plain-text table into valid GFM Markdown table
    out = out.replace(
      /Time\nExamination\nResult\s+3 Minutes\n[\s\S]*?vegatative state\./m,
      TESTLOG_005_TABLE
    );
    return out;
  }

  if (title === 'Homo sapien subterraneus') {
    // Remove OOC image generator tag and contributor credit lines
    out = out.replace(
      /^[ \t]*(?:''')?>\s*generating images[….]{1,3}\s*\[adobe firefly\](?:''')?[ \t]*\n?/gim,
      ''
    );
    out = out.replace(
      /^[ \t]*(?:''')?credit:\s*jormungandrprophet(?:''')?[ \t]*\n?/gim,
      ''
    );
    return out;
  }

  if (title === 'Eternal Cycle, Timeline Ω') {
    // Remove OOC contributor superscript attribution
    out = out.replace(/<sup>\s*jormungandrprophet\s*<\/sup>/gi, '');
    // Clean split bold inside Recording: Gap wikilink label
    out = out.replace(
      /\[\[Recording:\s*Gap#ΩA\|'''Recording:\s*Gap #Ω'''A\]\]/g,
      '[[Recording: Gap#ΩA|Recording: Gap #ΩA]]'
    );
    return out;
  }

  if (title === 'Recording: Gap') {
    // Remove contributor username glued directly after final sentence
    out = out.replace(/cocoon\.jormungandrprophet/gi, 'cocoon.');
    out = out.replace(/jormungandrprophet/gi, '');
    return out;
  }

  if (title === 'Znac') {
    // Strip trailing Credits block (contains User link, OC dates, Discord ref, and Culzeniatempicon.webp)
    out = out.replace(/\n*─+\n*===\s*Credits\s*===[\s\S]*$/i, '');
    // Replace ASCII dash layout bar for Named/Embracer
    out = out.replace(
      /<big>Named-+Embracer<\/big>-*/gi,
      '**Named** / **Embracer**'
    );
    // Fix 3x Znac Simulation Icon caption typo (matches spaces or underscores)
    out = out.replace(
      /(\[\[File:Znac[ _]Simulation[ _]Icon\.png\|[^\]]*)\|Znac:Manipulation\]\]/gi,
      '$1|Znac:Simulation]]'
    );
    // Fix 2x Znac Myalgicholisti Icon alt typo
    out = out.replace(
      /pouring smth into the gaping star-shaped gap,/gi,
      'pouring something into the gaping star-shaped gap.'
    );
    return out;
  }

  if (title === 'Locations') {
    out = out.replace(
      /Link has been removed for being against website guidelines\./gi,
      '[EXTERNAL LINK REDACTED]'
    );
    if (!/\[\[Alpha:Daeya\]\]/i.test(out)) {
      out = `## Sub-Hubs\n\n[[Alpha:Daeya]]\n\n[[Extra-Cyclic Locations & Domains]]\n\n[[Mythos Save 1 & 2 — Sub-Layers]]\n\n${out}`;
    }
    return out;
  }

  if (title === 'Factions') {
    if (!/\[\[The Studio\]\]/i.test(out)) {
      out = `${out.trimEnd()}\n\n## Sub-Hubs\n\n[[The Studio]]`;
    }
    return out;
  }

  if (title === 'Timeline Alpha, Daeya') {
    // Scrub OOC parenthetical @-mention and real-world media comparison sentence
    out = out.replace(
      /Founded by the Costava family,\s*\(\s*@[^)]+\)\s*The AMP Facility is similar \(and lightly inspired\) to the SCP Foundation and Umbrella Corporation\./i,
      'Founded by the Costava family.'
    );
    // Belt-and-suspenders structural cleanup for any remaining parenthetical @-mentions
    out = out.replace(/\(\s*@[^)]+\)\s*/g, '');
    out = out.replace(
      /The AMP Facility is similar \(and lightly inspired\) to the SCP Foundation and Umbrella Corporation\.\s*/gi,
      ''
    );
    return out;
  }

  return out;
}
