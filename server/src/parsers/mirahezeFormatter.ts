/**
 * Reformats legacy Miraheze prose/wall-of-text pages into the Ouroboros Database
 * terminal UI style: minimal boxed `##` headers, GFM metadata/chronology tables,
 * `>` blockquotes for transcripts/testimony/verse, fenced console blocks, bulleted
 * lists, and standalone boxed `[[...]]` navigation links.
 *
 * Operates on post-copy-edit Markdown so all copy edits and verbatim lore stay intact.
 * If an expected anchor is missing (e.g. synthetic test XML), each formatter returns
 * the input unchanged.
 */

const SUMMARY_OVERRIDES: Record<string, string> = {
  'Declassified Transcriptions':
    'Cognitohazard-flagged compilation of four recovered transcripts: Identity, Unfair, Subject #011 (1973 interview), and Conceptual Nature.',
  Host:
    'Subsidiary head dossier for Host (Ħ-0 / H████ I. Orion), the conceptual manifestation of entertainment overseeing The Studio (☎-0).',
  '☎':
    'Induction briefing and structural overview of The Studio subsidiary, detailing universal and occasional stages and its four-tier entity hierarchy.',
  'Eternal Cycle, Timeline Ω':
    'Timeline synopsis covering the Branch Division event linking Timelines A and Ω, Rosé Phōbos conceptual interference, and the theorized 2022–2023 transit route.',
  'Recording: Gap':
    'Contaminated contemporaneous-gap observation log (#ΩPrime) tracking Entity Rosé Phōbos across deep-time cocoon formation into Timeline A.',
  'Nexus.021':
    'Mandatory field protocol authored by Akhir Hathem covering timeline nexus day-night cycles, 240 KU cleansing erasure, and retreat procedures.',
  '005 TESTLOG 1':
    'Ridginite Scientific Institution experiment log testing Subject #5 nutrient-driven mitosis limits, culminating in incomplete clone Subject #5A.',
  'Matter Examination (#005)':
    'Ridginite Scientific Institution elemental analysis of Subject #5 under general anesthesia, noting sulphur, nitric acid, hydrogen, argon, and thermal hazards.',
  '1959-10-11':
    'Fractura Foundation terminal query session by ARKANEFLORES recovering Subject #011 internal intercept logs and cross-linking The Titan and the Tyrant.',
  'THE TITAN AND THE TYRANT':
    'Fractura Foundation archived verse record tied to the third 1959-10-11 log, recounting twin intertwined souls diverging into the Titan and the Tyrant.',
  Znac:
    'Genetically adaptive power system originating from Culzveinia (Manipulation, Augmentation, Simulation), with Culzveinia field monograph.',
};

export function resolveFormattedSummary(displayTitle: string): string | undefined {
  return Object.hasOwn(SUMMARY_OVERRIDES, displayTitle)
    ? SUMMARY_OVERRIDES[displayTitle]
    : undefined;
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

function escapeCell(raw: string): string {
  const flat = cleanText(raw);
  // Escape bare pipes outside [[...]] wikilinks so splitTableRow preserves links.
  let out = '';
  let depth = 0;
  for (let i = 0; i < flat.length; i++) {
    const ch = flat[i];
    if (ch === '[' && flat[i + 1] === '[') {
      depth += 1;
      out += '[[';
      i += 1;
    } else if (ch === ']' && flat[i + 1] === ']' && depth > 0) {
      depth -= 1;
      out += ']]';
      i += 1;
    } else if (ch === '|' && depth === 0) {
      out += '\\|';
    } else {
      out += ch;
    }
  }
  return out;
}

function mdTable(headers: [string, string], rows: Array<[string, string]>): string {
  const lines = [
    `| ${headers[0]} | ${headers[1]} |`,
    '| :--- | :--- |',
    ...rows.map(([k, v]) => `| **${escapeCell(k)}** | ${escapeCell(v)} |`),
  ];
  return lines.join('\n');
}

function blockquoteParagraphs(paragraphs: string[]): string {
  const cleanParas = paragraphs
    .map((p) =>
      p
        .split('\n')
        .map((ln) => ln.trim())
        .filter(Boolean)
    )
    .filter((arr) => arr.length > 0);
  const out: string[] = [];
  cleanParas.forEach((lines, idx) => {
    if (idx > 0) out.push('>');
    for (const ln of lines) {
      out.push(`> ${ln}`);
    }
  });
  return out.join('\n');
}

function splitParagraphBlocks(raw: string): string[] {
  return raw
    .split(/\n{2,}/)
    .map((b) =>
      b
        .split('\n')
        .map((ln) => ln.trim())
        .filter(Boolean)
        .join('\n')
    )
    .filter(Boolean);
}

function stripOuterBold(raw: string): string {
  return raw.trim().replace(/^\*\*([\s\S]*?)\*\*$/, '$1').trim();
}

function formatDeclassifiedTranscriptions(md: string): string {
  const trimmedLines = md.replace(/\r\n/g, '\n').split('\n').map((ln) => ln.trim());
  const normalized = trimmedLines.join('\n');

  const descIndices: number[] = [];
  trimmedLines.forEach((ln, idx) => {
    if (/^DESCRIPTION:$/i.test(ln)) descIndices.push(idx);
  });
  if (descIndices.length !== 4) return md;

  const sectionDefs: Array<{ heading: string; startLine: number; endLine: number }> = [
    { heading: 'IDENTITY', startLine: descIndices[0], endLine: descIndices[1] },
    { heading: 'UNFAIR', startLine: descIndices[1], endLine: descIndices[2] },
    { heading: 'SUBJECT #011', startLine: descIndices[2], endLine: descIndices[3] },
    { heading: 'CONCEPTUAL NATURE', startLine: descIndices[3], endLine: trimmedLines.length },
  ];

  // Verify expected titles appear in headers before transforming
  if (
    !normalized.includes('‘IDENTITY’') ||
    !normalized.includes('‘UNFAIR’') ||
    !normalized.includes('Junping Xi') ||
    !normalized.includes('THEORY ON CONCEPTUAL NATURE')
  ) {
    return md;
  }

  const parts: string[] = [
    '> **NOTICE:** The following transcriptions may possess unfiltered cognitohazards. View at your own risk.',
  ];

  const excerptNumerals = ['I', 'II', 'III', 'IV', 'V', 'VI'];

  for (const def of sectionDefs) {
    const slice = trimmedLines.slice(def.startLine, def.endLine);
    let description = '';
    let recovered = '';
    let current = '';
    const extraNotes: string[] = [];
    let bodyStart = 0;

    let i = 1; // skip 'DESCRIPTION:'
    while (i < slice.length && slice[i] === '') i += 1;
    const descLines: string[] = [];
    while (i < slice.length && slice[i] !== '' && !/^RECOVERED LOCATION:/i.test(slice[i])) {
      descLines.push(slice[i]);
      i += 1;
    }
    description = cleanText(descLines.join(' '));

    while (i < slice.length) {
      const ln = slice[i];
      if (!ln) {
        i += 1;
        continue;
      }
      if (/^RECOVERED LOCATION:/i.test(ln)) {
        recovered = cleanText(ln.replace(/^RECOVERED LOCATION:\s*/i, ''));
        i += 1;
        continue;
      }
      if (/^CURRENT LOCATION:/i.test(ln)) {
        current = cleanText(ln.replace(/^CURRENT LOCATION:\s*/i, ''));
        i += 1;
        continue;
      }
      if (
        def.heading === 'SUBJECT #011' &&
        (/^(THIS TAPE CONTAINS|INTERVIEW HAS BEEN TRANSLATED)/i.test(ln) || ln === '---')
      ) {
        if (ln !== '---') extraNotes.push(ln);
        i += 1;
        if (ln === '---') {
          bodyStart = i;
          break;
        }
        continue;
      }
      if (ln === '---') {
        i += 1;
        bodyStart = i;
        break;
      }
      bodyStart = i;
      break;
    }

    const metaRows: Array<[string, string]> = [];
    if (description) metaRows.push(['Description', description]);
    if (recovered) metaRows.push(['Recovered Location', recovered]);
    if (current) metaRows.push(['Archive Section', current]);
    if (extraNotes.length > 0) {
      metaRows.push(['Notes', extraNotes.join(' ')]);
    }

    parts.push('', `## ${def.heading}`, '', mdTable(['Field', 'Record'], metaRows));

    const bodyText = slice.slice(bodyStart).join('\n').trim();
    if (def.heading === 'SUBJECT #011') {
      const chunks = bodyText
        .split(/\n+---\n+/)
        .map((c) => c.trim())
        .filter((c) => c && c !== '---');
      chunks.forEach((chunk, idx) => {
        const label = excerptNumerals[idx] ?? String(idx + 1);
        const paras = splitParagraphBlocks(chunk);
        parts.push('', `### Excerpt ${label}`, '', blockquoteParagraphs(paras));
      });
    } else {
      const cleanBody = bodyText.replace(/\n+---\s*$/, '').trim();
      const paras = splitParagraphBlocks(cleanBody);
      parts.push('', blockquoteParagraphs(paras));
    }
  }

  return parts.join('\n');
}

function formatHost(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (
    !src.includes('Entity Designation') ||
    !src.includes('Backstory') ||
    !src.includes('Logging in')
  ) {
    return md;
  }

  const sections = src.split(/\n---\n/);
  if (sections.length < 3) return md;

  const headerLines = sections[0].split('\n').map((l) => l.trim()).filter(Boolean);
  const epigraph =
    headerLines.find((l) => l.startsWith("'") && l.endsWith("'")) ?? "'Me, myself, and I.'";
  const dbLine = headerLines.find((l) => l.includes('Studio Database'));
  const dbText = dbLine ? stripOuterBold(dbLine) : 'Studio Database █.01 | Studio Location 0.█';
  const dbParts = dbText.split('|').map((s) => s.trim());
  const epigraphQuote =
    dbParts.length === 2
      ? `> *${epigraph.replace(/^'|'$/g, '"')}* · **${dbParts[0].replace(/(█\.01)/, '`$1`')}** · **${dbParts[1].replace(/(0\.█)/, '`$1`')}**`
      : `> *${epigraph}* · **${dbText}**`;

  const accessLines = sections[1]
    .split('\n')
    .map((ln) => {
      const t = ln.trim();
      if (!t) return '';
      return stripOuterBold(t).replace(/\*\*/g, '');
    })
    .filter(Boolean);

  // Parse **Heading**\n\nContent blocks in sections[2]
  const fieldOrder: Array<{ key: string; val: string }> = [];
  const fieldRegex = /^\*\*([^*]+?)\*\*[ \t]*$/gm;
  const profileRaw = sections.slice(2).join('\n---\n');
  const matches = Array.from(profileRaw.matchAll(fieldRegex));
  if (matches.length === 0) return md;

  for (let i = 0; i < matches.length; i++) {
    const key = matches[i][1].trim();
    const start = (matches[i].index ?? 0) + matches[i][0].length;
    const end = i + 1 < matches.length ? (matches[i + 1].index ?? profileRaw.length) : profileRaw.length;
    const val = profileRaw.slice(start, end).trim();
    fieldOrder.push({ key, val });
  }

  const byKey = new Map(fieldOrder.map((f) => [f.key.toLowerCase(), f.val]));
  const profileLabels: Array<[string, string]> = [
    ['Designation', byKey.get('entity designation') ?? ''],
    ['True Name', byKey.get('true name') ?? ''],
    ['Title', byKey.get('nickname/title') ?? ''],
    ['Role', 'Subsidiary Head'],
    ['Status', byKey.get('status classification') ?? ''],
    ['Age', byKey.get('age') ?? ''],
    ['Gender', byKey.get('gender') ?? ''],
    ['Sexuality', byKey.get('sexuality') ?? ''],
    ['Weight', byKey.get('weight') ?? ''],
    ['Height', byKey.get('height') ?? ''],
    ['Species', byKey.get('species') ?? ''],
    ['Alignment', byKey.get('alignment') ?? ''],
    ['Likes', byKey.get('likes') ?? ''],
    ['Dislikes', byKey.get('dislikes') ?? ''],
    ['Goals', byKey.get('goals') ?? ''],
    ['Magic Type', byKey.get('magic type') ?? ''],
    ['Weakness', byKey.get('weakness') ?? ''],
    ['Soul Appearance', byKey.get('soul appearance') ?? ''],
  ].filter(([, v]) => Boolean(v)) as Array<[string, string]>;

  const appearance = byKey.get('appearance') ?? '';
  const personality = byKey.get('personality') ?? '';
  const habits = byKey.get('habits') ?? '';
  const backstory = byKey.get('backstory') ?? '';

  if (!appearance || !personality || !habits || !backstory) return md;

  return [
    epigraphQuote,
    '',
    '## ACCESS LOG',
    '',
    '```',
    ...accessLines,
    '```',
    '',
    '## PROFILE',
    '',
    mdTable(['Field', 'Value'], profileLabels),
    '',
    '## APPEARANCE',
    '',
    appearance,
    '',
    '## BEHAVIOR',
    '',
    personality,
    '',
    habits,
    '',
    '## HISTORY',
    '',
    backstory,
  ].join('\n');
}

function formatStudioPhone(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('### Briefing:') || !src.includes('### Description')) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim());
  const grabAfter = (marker: string): number => lines.findIndex((l) => l === marker);
  const accessIdx = grabAfter('### Access clearance:');
  const subIdx = grabAfter('### Subsidiary:');
  const briefIdx = grabAfter('### Briefing:');
  const descIdx = grabAfter('### Description');
  if (accessIdx < 0 || subIdx < 0 || briefIdx < 0 || descIdx < 0) return md;

  const access = lines.slice(accessIdx + 1, subIdx).filter(Boolean).join(' ');
  const subsidiary = lines.slice(subIdx + 1, briefIdx).filter(Boolean).join(' ');
  const briefingLines = lines.slice(briefIdx + 1, descIdx).filter(Boolean);

  const quoteIdx = briefingLines.findIndex((l) => l.includes('“The show is never over.”'));
  const briefingOut: string[] = [];
  briefingLines.forEach((ln, idx) => {
    if (idx === quoteIdx) {
      briefingOut.push(`> ${ln}`);
    } else {
      briefingOut.push(ln);
    }
    if (idx < briefingLines.length - 1) briefingOut.push('');
  });

  const descLines = lines.slice(descIdx + 1).filter(Boolean);
  const fewIdx = descLines.findIndex((l) => l.startsWith('The following locations are only present'));
  const hierIdx = descLines.findIndex((l) => l === 'Hierarchy');
  if (fewIdx < 0 || hierIdx < 0) return md;

  const stageIntroLines = descLines.slice(0, fewIdx);
  const firstStageIdx = stageIntroLines.findIndex((l) => l === 'The Radio Tower');
  if (firstStageIdx < 0) return md;

  const stageIntro = stageIntroLines.slice(0, firstStageIdx);
  const universalStages = stageIntroLines.slice(firstStageIdx);
  const occasionalLead = descLines[fewIdx];
  const occasionalStages = descLines.slice(fewIdx + 1, hierIdx);

  const hierSlice = descLines.slice(hierIdx + 1);
  const hierDesc = hierSlice.find((l) => l.startsWith('The Studio has a strict hierarchy')) ?? '';
  const tierLinks = hierSlice.filter((l) => /^\[\[[^\]]+\]\]$/.test(l));

  return [
    '## OVERVIEW',
    '',
    mdTable(
      ['Field', 'Record'],
      [
        ['Subsidiary', subsidiary],
        ['Access', access],
      ]
    ),
    '',
    ...briefingOut,
    '',
    '## STAGES',
    '',
    stageIntro.join('\n\n'),
    '',
    '### Universal',
    '',
    ...universalStages.map((s) => `- ${s}`),
    '',
    '### Occasional',
    '',
    occasionalLead,
    '',
    ...occasionalStages.map((s) => `- ${s}`),
    '',
    '## HIERARCHY',
    '',
    hierDesc,
    '',
    tierLinks.join('\n\n'),
  ].join('\n');
}

function formatEternalCycle(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('**Discovery:**') || !src.includes('**Addendum:**')) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim());
  const idxOf = (marker: string): number => lines.findIndex((l) => l === marker);
  const discIdx = idxOf('**Discovery:**');
  const elabIdx = idxOf('**Elaboration on Divergence Event:**');
  const evIdx = idxOf('**Significant Events:**');
  const assocIdx = idxOf('**Associated Files:**');
  const addIdx = idxOf('**Addendum:**');
  if (discIdx < 0 || elabIdx < 0 || evIdx < 0 || assocIdx < 0 || addIdx < 0) return md;

  const discovery = lines.slice(discIdx + 1, elabIdx).filter(Boolean);
  const divergence = lines.slice(elabIdx + 1, evIdx).filter(Boolean);
  const events = lines.slice(evIdx + 1, assocIdx).filter(Boolean);
  const assoc = lines.slice(assocIdx + 1, addIdx).filter(Boolean);
  const addendumRaw = lines.slice(addIdx + 1).filter(Boolean);

  const routeIntroIdx = addendumRaw.findIndex((l) => l.startsWith('This is the currently theorized route'));
  const routeIntro = routeIntroIdx >= 0 ? addendumRaw.slice(0, routeIntroIdx + 1) : addendumRaw;
  const routeLines = routeIntroIdx >= 0 ? addendumRaw.slice(routeIntroIdx + 1) : [];

  const routeRows: Array<[string, string]> = [];
  for (const rl of routeLines) {
    const colonIdx = rl.indexOf(': ');
    if (colonIdx > 0) {
      routeRows.push([rl.slice(0, colonIdx).trim(), rl.slice(colonIdx + 2).trim()]);
    } else {
      routeRows.push(['—', rl]);
    }
  }

  const parts: string[] = [
    '## DISCOVERY',
    '',
    discovery.join('\n\n'),
    '',
    '## DIVERGENCE',
    '',
    divergence.join('\n\n'),
    '',
    '## EVENTS',
    '',
    ...events.map((e) => `- ${e}`),
  ];

  if (assoc.length > 0) {
    parts.push('', assoc.join('\n\n'));
  }

  parts.push('', '## ADDENDUM', '', routeIntro.join('\n\n'));
  if (routeRows.length > 0) {
    parts.push('', mdTable(['Timestamp', 'Event'], routeRows));
  }

  return parts.join('\n');
}

function formatRecordingGap(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('Recording: Gap') || !src.includes('Location:') || !src.includes('{DATA LOST}')) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim()).filter(Boolean);
  const epigraph = lines.find((l) => l.startsWith("'") && l.endsWith("'")) ?? "'Falling, falling…'";
  const recLine = lines.find((l) => l.startsWith('Recording:')) ?? 'Recording: Gap #ΩPrime';
  const locLine = lines.find((l) => l.startsWith('Location:')) ?? '';
  const classLine = lines.find((l) => l.startsWith('Class:')) ?? '';
  const startIdx = lines.findIndex((l) => /^1 second-\s*/i.test(l));
  if (startIdx < 0) return md;

  const logRows: Array<[string, string]> = [];
  let inGapDots = false;
  for (let i = startIdx; i < lines.length; i++) {
    const ln = lines[i];
    if (ln === '•') {
      continue;
    }
    if (ln === '{DATA LOST}') {
      if (!inGapDots) {
        logRows.push(['`...`', '**{DATA LOST}**']);
        inGapDots = true;
      }
      continue;
    }
    const dashMatch = /^([^-\s][^]*?)-\s+(.+)$/.exec(ln);
    if (dashMatch) {
      logRows.push([dashMatch[1].trim(), dashMatch[2].trim()]);
    } else {
      logRows.push(['—', ln]);
    }
  }

  return [
    '## OVERVIEW',
    '',
    `> *${epigraph.replace(/^'|'$/g, '"')}*`,
    '',
    mdTable(
      ['Field', 'Record'],
      [
        ['Recording', recLine.replace(/^Recording:\s*/i, '').trim()],
        ['Location', locLine.replace(/^Location:\s*/i, '').trim()],
        ['Class', classLine.replace(/^Class:\s*/i, '').trim()],
      ]
    ),
    '',
    '## LOG',
    '',
    mdTable(['Elapsed', 'Observation'], logRows),
  ].join('\n');
}

function formatNexus021(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('**Briefing**') || !src.includes('**Summary**')) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim());
  const idxOf = (marker: string): number => lines.findIndex((l) => l === marker);
  const authorIdx = lines.findIndex((l) => /^By\s+/i.test(l));
  const briefIdx = idxOf('**Briefing**');
  const descIdx = idxOf('**Description**');
  const theoryIdx = idxOf('**Theory**');
  const obsIdx = idxOf('**Observations**');
  const sugIdx = idxOf('**Suggestions**');
  const prevIdx = idxOf('**Preventative Measures**');
  const sumIdx = idxOf('**Summary**');
  if (
    briefIdx < 0 ||
    descIdx < 0 ||
    theoryIdx < 0 ||
    obsIdx < 0 ||
    sugIdx < 0 ||
    prevIdx < 0 ||
    sumIdx < 0
  ) {
    return md;
  }

  const author =
    authorIdx >= 0 ? lines[authorIdx].replace(/^By\s+/i, '').trim() : 'Akhir Hathem';
  const grab = (a: number, b: number): string[] => lines.slice(a + 1, b).filter(Boolean);

  return [
    `> **AUTHOR:** ${author}`,
    '',
    '## BRIEFING',
    '',
    grab(briefIdx, descIdx).join('\n\n'),
    '',
    '## DESCRIPTION',
    '',
    grab(descIdx, theoryIdx).join('\n\n'),
    '',
    '## THEORY',
    '',
    grab(theoryIdx, obsIdx).join('\n\n'),
    '',
    '## OBSERVATIONS',
    '',
    grab(obsIdx, sugIdx).join('\n\n'),
    '',
    '## PROTOCOLS',
    '',
    '### Suggestions',
    '',
    ...grab(sugIdx, prevIdx).map((s) => `- ${s}`),
    '',
    '### Preventative Measures',
    '',
    grab(prevIdx, sumIdx).join('\n\n'),
    '',
    '## SUMMARY',
    '',
    ...grab(sumIdx, lines.length).map((s) => `- ${s}`),
  ].join('\n');
}

function formatTestlog005(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (
    !src.includes('## RIDGINITE SCIENTIFIC INSTITUTION') ||
    !src.includes('| Time | Examination | Result |')
  ) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim());
  const bgIdx = lines.findIndex((l) => l.startsWith('Background Information:'));
  const tableIdx = lines.findIndex((l) => l === '| Time | Examination | Result |');
  const concIdx = lines.findIndex((l) => l.startsWith('Test Conclusion:'));
  if (bgIdx < 0 || tableIdx < 0 || concIdx < 0) return md;

  const headerLines = lines.slice(1, bgIdx).filter(Boolean);
  const supLine = headerLines.find((l) => l.startsWith('Supervisor:')) ?? '';
  const dateLine = headerLines.find((l) => l.startsWith('Date:')) ?? '';
  const subjLine = headerLines.find((l) => l.startsWith('Subject(s):')) ?? '';
  const experiment = headerLines.find(
    (l) => !l.startsWith('Supervisor:') && !l.startsWith('Date:') && !l.startsWith('Subject(s):')
  ) ?? '';

  const bgLines = lines.slice(bgIdx, tableIdx).filter(Boolean);
  const tableEndIdx = lines.findIndex((l, idx) => idx > tableIdx && l === '');
  const tableLines = lines.slice(tableIdx, tableEndIdx >= 0 ? tableEndIdx : concIdx).filter(Boolean);

  const concLines = lines.slice(concIdx).filter(Boolean);
  const afterIdx = concLines.findIndex((l) => l === 'Afterthoughts:');
  const postIdx = concLines.findIndex((l) => l.startsWith('After-Test Examinations:'));

  const concBody = afterIdx >= 0 ? concLines.slice(0, afterIdx).join(' ') : concLines.join(' ');
  const afterBody =
    afterIdx >= 0 && postIdx > afterIdx
      ? concLines.slice(afterIdx + 1, postIdx).join(' ')
      : '';
  const postBody = postIdx >= 0 ? concLines.slice(postIdx).join(' ') : '';

  const concParas = [concBody];
  if (afterBody) concParas.push(`**Afterthoughts:** ${afterBody}`);
  if (postBody) concParas.push(`**${postBody.replace(/^After-Test Examinations:\s*/, 'After-Test Examinations:** ')}`);

  return [
    '## RIDGINITE SCIENTIFIC INSTITUTION',
    '',
    mdTable(
      ['Field', 'Record'],
      [
        ['Experiment', experiment],
        ['Supervisor', supLine.replace(/^Supervisor:\s*/i, '')],
        ['Date', dateLine.replace(/^Date:\s*/i, '')],
        ['Subject(s)', subjLine.replace(/^Subject\(s\):\s*/i, '')],
      ]
    ),
    '',
    '## BACKGROUND',
    '',
    bgLines.join('\n\n'),
    '',
    '## EXAMINATION',
    '',
    tableLines.join('\n'),
    '',
    '## CONCLUSION',
    '',
    concParas.join('\n\n'),
  ].join('\n');
}

function formatMatterExamination005(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('Examination and Viewing of the matter') || !src.includes('Results:')) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim());
  const examIdx = lines.findIndex((l) => l.startsWith('Examination and Viewing'));
  const dirIdx = lines.findIndex((l) => l.startsWith('Experiment Director:'));
  const invIdx = lines.findIndex((l) => l.startsWith('Investigators:'));
  const dateIdx = lines.findIndex((l) => l.startsWith('Date:'));
  const subjIdx = lines.findIndex((l) => l.startsWith('Subject(s):'));
  const bgIdx = lines.findIndex((l) => l.startsWith('Background Information:'));
  const survIdx = lines.findIndex((l) => l.startsWith('Surveillance footage'));
  const resIdx = lines.findIndex((l) => l.startsWith('Results:'));
  const aftIdx = lines.findIndex((l) => l.startsWith('Afterthoughts:'));
  if (
    examIdx < 0 ||
    dirIdx < 0 ||
    invIdx < 0 ||
    dateIdx < 0 ||
    subjIdx < 0 ||
    bgIdx < 0 ||
    resIdx < 0 ||
    aftIdx < 0
  ) {
    return md;
  }

  const bgEnd = survIdx >= 0 ? survIdx : resIdx;
  const bgParas = lines.slice(bgIdx, bgEnd).filter(Boolean);
  const resParas = lines.slice(resIdx, aftIdx).filter(Boolean);
  const aftLine = lines[aftIdx];

  return [
    '## RIDGINITE SCIENTIFIC INSTITUTION',
    '',
    mdTable(
      ['Field', 'Record'],
      [
        ['Examination', lines[examIdx]],
        ['Experiment Director', lines[dirIdx].replace(/^Experiment Director:\s*/i, '')],
        ['Investigators', lines[invIdx].replace(/^Investigators:\s*/i, '')],
        ['Date', lines[dateIdx].replace(/^Date:\s*/i, '')],
        ['Subject(s)', lines[subjIdx].replace(/^Subject\(s\):\s*/i, '')],
      ]
    ),
    '',
    '## BACKGROUND',
    '',
    bgParas.join('\n\n'),
    '',
    '## RESULTS',
    '',
    '> **Surveillance:** Surveillance footage taken from camera.',
    '',
    resParas.join('\n\n'),
    '',
    '## AFTERTHOUGHTS',
    '',
    aftLine,
    '',
    '> *— End of Log — (Side left blank intentionally)*',
  ].join('\n');
}

function format19591011(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('fractura foundation') || !src.includes('[ALL SYSTEMS OFFLINE]')) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim());
  const imgLine = lines.find((l) => l.startsWith('![Fractura.png]'));
  const sessionStart = lines.findIndex((l) => l === 'fractura foundation');
  const clearIdx = lines.findIndex((l) => /^clearance:\s*archived$/i.test(l));
  const beginIdx = lines.findIndex((l) => /^begin record$/i.test(l));
  const notesIdx = lines.findIndex((l) => /^Notes:$/i.test(l));
  const divIdx = lines.findIndex((l, idx) => idx > (notesIdx >= 0 ? notesIdx : 0) && l === '---');
  const log3Idx = lines.findIndex(
    (l, idx) => idx > (divIdx >= 0 ? divIdx : 0) && /^\[ERROR!/i.test(l)
  );
  const linkIdx = lines.findIndex((l) => l.includes('[[THE TITAN AND THE TYRANT'));

  if (sessionStart < 0 || clearIdx < 0 || beginIdx < 0 || divIdx < 0 || log3Idx < 0 || linkIdx < 0) {
    return md;
  }

  const sessionLines = lines.slice(sessionStart, clearIdx).filter(Boolean);
  const log1Meta: Array<[string, string]> = [];
  for (const ml of lines.slice(clearIdx, beginIdx).filter(Boolean)) {
    const ci = ml.indexOf(':');
    if (ci > 0) {
      const k = ml.slice(0, ci).trim();
      const label = k.charAt(0).toUpperCase() + k.slice(1);
      log1Meta.push([label, ml.slice(ci + 1).trim()]);
    }
  }

  const transcriptRaw = lines
    .slice(beginIdx + 1, notesIdx >= 0 ? notesIdx : divIdx)
    .join('\n')
    .trim();
  const transcriptParas = splitParagraphBlocks(transcriptRaw);

  const notesBody =
    notesIdx >= 0
      ? lines
          .slice(notesIdx + 1, divIdx)
          .filter(Boolean)
          .join(' ')
          .replace(/\s*-\s*Alias Flores\s*$/i, '')
          .trim()
      : '';

  const afterDiv = lines.slice(divIdx + 1);
  const fileMissingIdx = afterDiv.findIndex((l) => /^\[FILE MISSING\]$/i.test(l));
  const log2Lines =
    fileMissingIdx >= 0 ? afterDiv.slice(0, fileMissingIdx + 1).filter(Boolean) : [];
  const log3StartRel = fileMissingIdx >= 0 ? fileMissingIdx + 1 : 0;
  const log3ErrRel = afterDiv.findIndex(
    (l, idx) => idx >= log3StartRel && /^\[ERROR!/i.test(l)
  );
  const log3Lines =
    log3ErrRel >= 0 ? afterDiv.slice(log3StartRel, log3ErrRel + 1).filter(Boolean) : [];

  const log3MetaStart = lines.findIndex((l, idx) => idx > log3Idx && /^clearance:/i.test(l));
  const log3Meta: Array<[string, string]> = [];
  if (log3MetaStart >= 0) {
    for (const ml of lines.slice(log3MetaStart, linkIdx).filter(Boolean)) {
      const ci = ml.indexOf(':');
      if (ci > 0) {
        const k = ml.slice(0, ci).trim();
        const label = k.charAt(0).toUpperCase() + k.slice(1);
        log3Meta.push([label, ml.slice(ci + 1).trim()]);
      }
    }
  }

  const parts: string[] = [];
  if (imgLine) parts.push(imgLine, '');
  parts.push('## TERMINAL SESSION', '', '```', ...sessionLines, '```');
  parts.push('', '## LOG 01', '', mdTable(['Field', 'Record'], log1Meta));
  parts.push('', blockquoteParagraphs(transcriptParas));
  if (notesBody) {
    parts.push('', `> **Notes (Alias Flores):** ${notesBody}`);
  }
  if (log2Lines.length > 0) {
    parts.push('', '## LOG 02', '', '```', ...log2Lines, '```');
  }
  parts.push('', '## LOG 03', '', '```', ...log3Lines, '```');
  if (log3Meta.length > 0) {
    parts.push('', mdTable(['Field', 'Record'], log3Meta));
  }
  parts.push('', lines[linkIdx]);

  return parts.join('\n');
}

function formatTitanAndTyrant(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('fractura foundation') || !src.includes('The Titan and the Tyrant')) {
    return md;
  }

  const lines = src.split('\n').map((l) => l.trim());
  const imgLine = lines.find((l) => l.startsWith('![Fractura.png]'));
  const titleIdx = lines.findIndex((l) => l === 'The Titan and the Tyrant');
  if (titleIdx < 0) return md;

  const poemRaw = lines.slice(titleIdx + 1).join('\n').trim();
  const stanzas = splitParagraphBlocks(poemRaw);
  if (stanzas.length < 3) return md;

  const parts: string[] = [];
  if (imgLine) parts.push(imgLine, '');
  parts.push('## RECORD', '', '> **SOURCE:** Fractura Foundation', '', blockquoteParagraphs(stanzas));
  return parts.join('\n');
}

function formatQxituanMountains(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('Megru') || !src.includes('Yotema')) {
    return md;
  }

  const paras = splitParagraphBlocks(src);
  return [
    '## OVERVIEW',
    '',
    mdTable(
      ['Field', 'Record'],
      [
        ['Region', 'Uncharted Ocean (Timeline Alpha, Daeya)'],
        ['Cycle', 'Opens once per decade'],
        ['Inhabitants', 'Megru (subterranean) · Yotema (highland)'],
        ['Anomaly', 'Anti-magic dust-storm shroud; shifting island position'],
      ]
    ),
    '',
    '## ATTACHED DOCUMENT',
    '',
    '*Mariner testimony.*',
    '',
    blockquoteParagraphs(paras),
  ].join('\n');
}

function formatZnac(md: string): string {
  const src = md.replace(/\r\n/g, '\n');
  if (!src.includes('## Power of Evolution') || !src.includes('Culzveinia')) {
    return md;
  }

  let body = src;
  // Normalize section headers to clean minimal labels inside ATTACHED DOCUMENT
  const exactReplacements: Array<[string, string]> = [
    ['## Power of Evolution', '### Power of Evolution'],
    ['### Category:POWER DYNAMIC', '### Categories'],
    ['### Usage:POWER WIELDING', '### Usage'],
    ["### Attribute:MULTI'POWER", '### Multi-Power'],
    ['### Advancement:POWER UPGRADE', '### Advancement'],
    ['### Physical Difference:POWER DIFFERENCE', '### Physical Difference'],
    ["### Consequence:Power's Cost", '### Consequences'],
    ['**CULZVEINIA PREMISE--**', '#### Culzveinia Premise'],
    ['**OUROBOROS PREMISE--**', '#### Ouroboros Premise'],
    ['#### -Named', '#### Named'],
    ['#### -Embracer', '#### Embracer'],
    ['##### -Outer ring', '##### Outer Ring'],
    ['##### -Inner ring', '##### Inner Ring'],
    ['##### -Amplification', '##### Amplification'],
    ['##### -Transformation', '##### Transformation'],
    ['##### -UI', '##### UI'],
    ['##### -Scripture', '##### Scripture'],
    ['##### -Manipulation', '##### Manipulation'],
    ['##### -Augmentation', '##### Augmentation'],
    ['##### -Simulation', '##### Simulation'],
    ['##### -Kuruprionbhide', '##### Kuruprionbhide'],
    ['##### -Acuterejviscera', '##### Acuterejviscera'],
    ['##### -Myalgicholisti', '##### Myalgicholisti'],
  ];
  for (const [oldStr, newStr] of exactReplacements) {
    body = body.replaceAll(oldStr, newStr);
  }

  // Convert standalone bold curly-quote epigraph lines into blockquotes
  body = body.replace(/^[ \t]*\*\*“(.+?)”\*\*[ \t]*$/gm, '> *“$1”*');
  // Convert [-] markers to standard unordered list bullets
  body = body.replace(/^\[-\][ \t]+(.+)$/gm, '- $1');
  // Remove standalone --- lines immediately preceding headings
  body = body.replace(/^---[ \t]*\n+(?=#{2,6}[ \t])/gm, '');
  // Collapse excessive blank lines
  body = body.replace(/\n{3,}/g, '\n\n').trim();

  return [
    '## OVERVIEW',
    '',
    mdTable(
      ['Field', 'Record'],
      [
        ['System', "Znac ('Z')"],
        ['Origin', 'Culzveinia (introduced to Alpha:Daeya via pre-Terran Wave rifts)'],
        [
          'Mechanism',
          'Trauma-triggered genetic evolution anchored in an internal organ vessel (max 79 theoretical; 3 observed)',
        ],
        [
          'Categories',
          'Manipulation (Outer / Inner) · Augmentation (Amplification / Transformation) · Simulation (UI / Scripture)',
        ],
        [
          'Advancements',
          'Named (sentient autonomous power) · Embracer (full-body conversion)',
        ],
        ['Disorders', 'Kuruprionbhide · Acuterejviscera · Myalgicholisti'],
      ]
    ),
    '',
    '## ATTACHED DOCUMENT',
    '',
    '*Culzveinia field monograph.*',
    '',
    body,
  ].join('\n');
}

export function formatMirahezeTerminalMarkdown(displayTitle: string, markdown: string): string {
  switch (displayTitle) {
    case 'Declassified Transcriptions':
      return formatDeclassifiedTranscriptions(markdown);
    case 'Host':
      return formatHost(markdown);
    case '☎':
      return formatStudioPhone(markdown);
    case 'Eternal Cycle, Timeline Ω':
      return formatEternalCycle(markdown);
    case 'Recording: Gap':
      return formatRecordingGap(markdown);
    case 'Nexus.021':
      return formatNexus021(markdown);
    case '005 TESTLOG 1':
      return formatTestlog005(markdown);
    case 'Matter Examination (#005)':
      return formatMatterExamination005(markdown);
    case '1959-10-11':
      return format19591011(markdown);
    case 'THE TITAN AND THE TYRANT':
      return formatTitanAndTyrant(markdown);
    case 'Qxituan Mountains':
      return formatQxituanMountains(markdown);
    case 'Znac':
      return formatZnac(markdown);
    default:
      return markdown;
  }
}
