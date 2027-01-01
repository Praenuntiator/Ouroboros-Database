import crypto from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import {
  OUROBOROS_CATEGORIES,
  type ClearanceLevel,
  type DossierEntry,
  type OuroborosCategory,
} from '../types.js';
import {
  FULL_MARKDOWN_OVERRIDES,
  applyPreScrub,
  resolveAliases,
  resolveAuthorNode,
  resolveDisplayTitle,
  resolveFileCaption,
} from './mirahezeOverrides.js';
import { applyCopyEdits } from './mirahezeCopyEdits.js';
import {
  formatMirahezeTerminalMarkdown,
  resolveFormattedSummary,
} from './mirahezeFormatter.js';

export { OUROBOROS_CATEGORIES, type OuroborosCategory };

interface RawPage {
  title?: string;
  ns?: number | string;
  id?: number | string;
  revision?: {
    timestamp?: string;
    contributor?: { username?: string };
    text?: string | { '#text'?: string };
  };
}

const EXCLUDED_TITLES = new Set(['Test Article', 'Uncategorized']);

const FILE_LAYOUT_PARAM_RE =
  /^(?:left|right|center|none|thumb|thumbnail|frame|frameless|border|upright(?:=.*)?|baseline|middle|sub|super|text-top|text-bottom|top|bottom|link=.*|class=.*|\d*x?\d+px)$/i;

const TABLE_ATTR_PREFIX_RE =
  /^\s*(?:(?:style|class|align|valign|colspan|rowspan|width|height|bgcolor|scope|id|border|cellpadding|cellspacing)\s*=\s*(?:"[^"]*"|'[^']*'|[^\s|]+)\s*)+\|\s*/i;

function normalizeFullwidth(input: string): string {
  let out = '';
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code >= 0xff01 && code <= 0xff5e) {
      out += String.fromCharCode(code - 0xfee0);
    } else if (code === 0x3000) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  return out;
}

function inferCategory(title: string): OuroborosCategory {
  const lower = title.toLowerCase();
  if (title === 'Studio Hub' || title === '☎' || lower === 'host') {
    return 'Factions';
  }
  if (
    title === 'Incidents' ||
    lower === '1959-10-11' ||
    lower.includes('titan and the tyrant') ||
    lower.includes('testlog') ||
    lower.includes('matter examination')
  ) {
    return 'Incidents';
  }
  if (
    title === 'Communications' ||
    lower.includes('recording: gap') ||
    lower.includes('declassified transcription')
  ) {
    return 'Communications';
  }
  if (
    title === 'Prime//Omega Hub' ||
    title === 'ALPHA//OMEGA' ||
    lower.includes('eternal cycle')
  ) {
    return 'Locations';
  }
  if (lower.includes('homo sapien')) {
    return 'Entities';
  }
  if (title === 'Entities') return 'Entities';
  if (title === 'Factions' || lower.includes('timeline alpha')) return 'Factions';
  if (title === 'Locations' || lower.includes('nexus')) return 'Locations';
  if (title === 'Systems' || lower.includes('znac')) return 'Systems';
  return 'Incidents';
}

/**
 * Omniversal clearance rubric (calibrated from explicit owner directives):
 * - 5 (Administrator): Core Ouroboros Database apex/command/axioms only (none currently).
 * - 4 (Inner Ouroboros): High-tier core Database internal divisions/threats only (none currently).
 * - 3 (Outer Ouroboros): Direct Database subsidiaries (Host, ☎), cognitohazard compilations (Declassified Transcriptions), and embodied Concepts.
 * - 2 (Member): Extra-cyclic/inter-cyclic records (Eternal Cycle, Recording: Gap) and sealed/biometric-gated lab/terminal vaults.
 * - 1 (Visitor): Default for all single-timeline/regional dossiers, individual extra-cyclic locations (Nexus.021), systems (Znac), hubs, and public records (no blanket `████` bump).
 */
function inferClearance(title: string, _body: string): ClearanceLevel {
  const lower = title.toLowerCase();
  if (
    title === '☎' ||
    lower === 'host' ||
    lower.includes('declassified')
  ) {
    return 3; // Outer Ouroboros
  }
  if (
    lower.includes('eternal cycle') ||
    lower.includes('recording: gap') ||
    lower === '1959-10-11' ||
    lower.includes('titan and the tyrant') ||
    lower.includes('homo sapien') ||
    lower.includes('testlog') ||
    lower.includes('matter examination')
  ) {
    return 2; // Member
  }
  return 1; // Visitor
}

function extractWikiFiles(wikitext: string): string[] {
  const files = new Set<string>();
  const regex = /\[\[File:([^\]|]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(wikitext)) !== null) {
    files.add(match[1].trim());
  }
  return Array.from(files);
}

function findInnerOuroborosEnd(line: string, openIdx: number): number {
  let search = openIdx + '||INNER_OUROBOROS:'.length;
  while (search < line.length) {
    const idx = line.indexOf('||', search);
    if (idx === -1) return -1;
    const prevIsWs = idx > 0 && /\s/.test(line[idx - 1]);
    const nextChar = line[idx + 2];
    const nextIsWs = nextChar !== undefined && /\s/.test(nextChar);
    const afterTrimmed = line.slice(idx + 2).trimStart();
    // Treat ` || ` as literal text inside the spoiler when another closing `||` follows
    if (prevIsWs && nextIsWs && afterTrimmed.length > 0 && !afterTrimmed.startsWith('||')) {
      search = idx + 2;
      continue;
    }
    return idx;
  }
  return -1;
}

/**
 * Splits a MediaWiki table cell line on `||` or `!!` while ignoring delimiters
 * inside `[[...]]` wikilinks or `||INNER_OUROBOROS:...||` spoiler markers.
 */
function splitWikiRowCells(line: string, delimiter: '||' | '!!'): string[] {
  const cells: string[] = [];
  let current = '';
  let linkDepth = 0;

  for (let i = 0; i < line.length; i++) {
    if (line[i] === '[' && line[i + 1] === '[') {
      linkDepth += 1;
      current += '[[';
      i += 1;
      continue;
    }
    if (line[i] === ']' && line[i + 1] === ']' && linkDepth > 0) {
      linkDepth -= 1;
      current += ']]';
      i += 1;
      continue;
    }
    if (linkDepth === 0 && line.startsWith('||INNER_OUROBOROS:', i)) {
      const endIdx = findInnerOuroborosEnd(line, i);
      if (endIdx !== -1) {
        current += line.slice(i, endIdx + 2);
        i = endIdx + 1;
        continue;
      }
    }
    if (linkDepth === 0 && line[i] === delimiter[0] && line[i + 1] === delimiter[1]) {
      cells.push(current);
      current = '';
      i += 1;
      continue;
    }
    current += line[i];
  }
  cells.push(current);
  return cells;
}

function cleanTableCellText(raw: string): string {
  return raw
    .replace(TABLE_ATTR_PREFIX_RE, '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/\n+/g, ' ')
    .replace(/\|/g, '\\|')
    .trim();
}

function flattenNestedTableForCell(markdown: string): string {
  const lines = markdown
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !/^\|\s*---(?:\s*\|\s*---)*\s*\|$/.test(l) && l !== '---');

  const flattened = lines.map((line) => {
    if (line.startsWith('|') && line.endsWith('|') && line.length > 1) {
      return line
        .slice(1, -1)
        .split(/(?<!\\)\|/)
        .map((part) => part.replace(/\\\|/g, '|').trim())
        .filter(Boolean)
        .join(' / ');
    }
    if (line.startsWith('>')) {
      return line.replace(/^>\s?/, '').trim();
    }
    return line;
  });

  return flattened.filter(Boolean).join('; ');
}

function flattenNestedWikiTables(innerLines: string[]): string[] {
  const out: string[] = [];
  let i = 0;

  while (i < innerLines.length) {
    if (/^\s*\{\|/.test(innerLines[i])) {
      const nested: string[] = [];
      let depth = 1;
      let trailing = '';
      i += 1;
      while (i < innerLines.length && depth > 0) {
        if (/^\s*\{\|/.test(innerLines[i])) {
          depth += 1;
          nested.push(innerLines[i]);
        } else {
          const closeMatch = /^\s*\|\}(.*)$/.exec(innerLines[i]);
          if (closeMatch) {
            depth -= 1;
            if (depth > 0) {
              nested.push(innerLines[i]);
            } else {
              trailing = closeMatch[1].trim();
            }
          } else {
            nested.push(innerLines[i]);
          }
        }
        i += 1;
      }
      const rendered = flattenNestedTableForCell(convertSingleWikiTable(nested));
      if (rendered) out.push(rendered);
      if (trailing) out.push(trailing);
      continue;
    }
    out.push(innerLines[i]);
    i += 1;
  }

  return out;
}

function convertSingleWikiTable(rawInnerLines: string[]): string {
  const innerLines = flattenNestedWikiTables(rawInnerLines);
  const filtered = innerLines.filter((l) => !/^\s*\|\+/.test(l));
  const hasRowSep = filtered.some((l) => /^\s*\|-/.test(l));
  const hasHeader = filtered.some((l) => /^\s*!/.test(l));
  const hasInlineMulti = filtered.some((l) => {
    const trimmed = l.trim();
    if (trimmed.startsWith('||INNER_OUROBOROS:')) return false;
    if (trimmed.startsWith('!')) return splitWikiRowCells(trimmed.slice(1), '!!').length > 1;
    if (trimmed.startsWith('||')) return true;
    if (trimmed.startsWith('|')) return splitWikiRowCells(trimmed.slice(1), '||').length > 1;
    return false;
  });
  const leadingPipeCount = filtered.filter((l) => /^\s*\|(?!-|\})/.test(l)).length;

  // Single-cell UI panel: do NOT turn into a 1-column Markdown table
  if (!hasRowSep && !hasHeader && !hasInlineMulti && leadingPipeCount <= 1) {
    const panelLines = [...filtered];
    for (let i = 0; i < panelLines.length; i++) {
      if (/^\s*\|/.test(panelLines[i])) {
        panelLines[i] = panelLines[i]
          .replace(/^\s*\|\s?/, '')
          .replace(TABLE_ATTR_PREFIX_RE, '');
        break;
      }
    }
    const body = panelLines.join('\n').replace(/<br\s*\/?>/gi, '\n').trim();
    if (!body) return '';

    const nonEmptyLines = body.split('\n').filter((l) => l.trim().length > 0);
    // Short terminal prompt/status panels become clean blockquotes; long prose is framed with rules
    if (body.length <= 280 && nonEmptyLines.length <= 6) {
      const quoted = body
        .split('\n')
        .map((l) => (l.trim().length > 0 ? `> ${l.trim()}` : '>'))
        .join('\n');
      return `\n${quoted}\n`;
    }
    return `\n---\n\n${body}\n\n---\n`;
  }

  // Genuine multi-row or multi-column wikitable -> GFM Markdown table
  interface TableRow {
    isHeader: boolean;
    cells: string[];
  }
  const rows: TableRow[] = [];
  let currentCells: string[] = [];
  let currentIsHeader = false;
  let currentCellBuffer: string[] | null = null;

  const flushCell = () => {
    if (currentCellBuffer !== null) {
      currentCells.push(cleanTableCellText(currentCellBuffer.join('\n')));
      currentCellBuffer = null;
    }
  };

  const flushRow = () => {
    flushCell();
    if (currentCells.length > 0) {
      rows.push({ isHeader: currentIsHeader, cells: currentCells });
      currentCells = [];
      currentIsHeader = false;
    }
  };

  for (const rawLine of filtered) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (currentCellBuffer !== null && currentCellBuffer.length > 0) {
        currentCellBuffer.push('');
      }
      continue;
    }
    if (/^\|-/.test(trimmed)) {
      flushRow();
      continue;
    }
    if (trimmed.startsWith('!')) {
      flushCell();
      currentIsHeader = currentCells.length === 0 ? true : currentIsHeader;
      const parts = splitWikiRowCells(trimmed.slice(1), '!!');
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1) {
          currentCells.push(cleanTableCellText(parts[i]));
        } else {
          currentCellBuffer = [parts[i]];
        }
      }
      continue;
    }
    if (trimmed.startsWith('||') && !trimmed.startsWith('||INNER_OUROBOROS:')) {
      flushCell();
      const parts = splitWikiRowCells(trimmed.slice(2), '||');
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1) {
          currentCells.push(cleanTableCellText(parts[i]));
        } else {
          currentCellBuffer = [parts[i]];
        }
      }
      continue;
    }
    if (trimmed.startsWith('|') && !trimmed.startsWith('||INNER_OUROBOROS:')) {
      flushCell();
      const parts = splitWikiRowCells(trimmed.slice(1), '||');
      for (let i = 0; i < parts.length; i++) {
        if (i < parts.length - 1) {
          currentCells.push(cleanTableCellText(parts[i]));
        } else {
          currentCellBuffer = [parts[i]];
        }
      }
      continue;
    }
    if (currentCellBuffer !== null) {
      currentCellBuffer.push(trimmed);
    } else {
      currentCellBuffer = [trimmed];
    }
  }
  flushRow();

  if (rows.length === 0) return '';

  const colCount = Math.max(...rows.map((r) => r.cells.length));
  const pad = (cells: string[]): string[] => {
    const next = [...cells];
    while (next.length < colCount) next.push('');
    return next;
  };

  const headerRow = pad(rows[0].cells);
  const dataRows = rows.slice(1).map((r) => pad(r.cells));
  const separator = Array.from({ length: colCount }, () => '---');

  const lines = [
    `| ${headerRow.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...dataRows.map((cells) => `| ${cells.join(' | ')} |`),
  ];
  return `\n${lines.join('\n')}\n`;
}

function convertWikiTables(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    if (/^\s*\{\|/.test(lines[i])) {
      const inner: string[] = [];
      let depth = 1;
      let trailing = '';
      i += 1;
      while (i < lines.length && depth > 0) {
        if (/^\s*\{\|/.test(lines[i])) {
          depth += 1;
          inner.push(lines[i]);
        } else {
          const closeMatch = /^\s*\|\}(.*)$/.exec(lines[i]);
          if (closeMatch) {
            depth -= 1;
            if (depth > 0) {
              inner.push(lines[i]);
            } else {
              trailing = closeMatch[1].trim();
            }
          } else {
            inner.push(lines[i]);
          }
        }
        i += 1;
      }
      out.push(convertSingleWikiTable(inner));
      if (trailing) {
        out.push(trailing);
      }
      continue;
    }
    out.push(lines[i]);
    i += 1;
  }

  return out.join('\n');
}

function formatFileEmbedInner(rawInner: string): string | null {
  const parts = rawInner.split('|');
  const fileName = (parts[0] ?? '').trim();
  if (!fileName) return null;
  const safeFile = fileName.replace(/\s+/g, '_');

  let caption: string | undefined;
  let altText: string | undefined;

  for (const rawParam of parts.slice(1)) {
    const param = rawParam.trim();
    if (!param) continue;
    if (/^alt\s*=/i.test(param)) {
      altText = param.replace(/^alt\s*=/i, '').trim();
      continue;
    }
    if (FILE_LAYOUT_PARAM_RE.test(param)) {
      continue;
    }
    caption = param;
  }

  const resolved = resolveFileCaption(fileName, caption, altText)
    .replace(/\r?\n/g, ' ')
    .replace(/\[/g, '(')
    .replace(/\]/g, ')')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return `\n![${resolved}](/api/media/${encodeURIComponent(safeFile)})\n`;
}

function unwrapNestedWikilink(rawInner: string): string {
  const pipeIdx = rawInner.indexOf('|');
  const label = pipeIdx !== -1 ? rawInner.slice(pipeIdx + 1) : rawInner;
  return label.trim();
}

/**
 * Single-pass O(n) stack scanner for [[File:...]] embeds that handles nested
 * [[Target|Label]] wikilinks, single brackets, and newlines in captions with
 * zero quadratic backtracking on unclosed tokens.
 */
function convertFileEmbeds(text: string): string {
  interface EmbedFrame {
    isFile: boolean;
    prefix: string;
    chunks: string[];
  }

  const lower = text.toLowerCase();
  const stack: EmbedFrame[] = [{ isFile: false, prefix: '', chunks: [] }];
  let fileDepth = 0;
  let i = 0;

  while (i < text.length) {
    if (text[i] === '[' && text[i + 1] === '[') {
      if (lower.startsWith('[[file:', i)) {
        stack.push({ isFile: true, prefix: text.slice(i, i + 7), chunks: [] });
        fileDepth += 1;
        i += 7;
        continue;
      }
      stack.push({ isFile: false, prefix: '[[', chunks: [] });
      i += 2;
      continue;
    }

    if (text[i] === ']' && text[i + 1] === ']' && stack.length > 1) {
      const topFrame = stack[stack.length - 1];
      // Handle `cap [note]]]` without breaking nested `[[Target]]]]`
      if (topFrame.isFile && text[i + 2] === ']' && text[i + 3] !== ']') {
        topFrame.chunks.push(']');
        i += 1;
        continue;
      }
      const frame = stack.pop()!;
      const inner = frame.chunks.join('');
      const parent = stack[stack.length - 1];

      if (frame.isFile) {
        fileDepth -= 1;
        const formatted = formatFileEmbedInner(inner);
        if (formatted === null) {
          parent.chunks.push(frame.prefix, inner, ']]');
        } else if (fileDepth > 0) {
          const fallback = inner.split('|').pop()?.trim() ?? '';
          parent.chunks.push(fallback);
        } else {
          parent.chunks.push(formatted);
          if (text[i + 2] === '\n') {
            i += 3;
            continue;
          }
        }
      } else if (fileDepth > 0) {
        parent.chunks.push(unwrapNestedWikilink(inner));
      } else {
        parent.chunks.push(frame.prefix, inner, ']]');
      }

      i += 2;
      continue;
    }

    stack[stack.length - 1].chunks.push(text[i]);
    i += 1;
  }

  // Flatten any unclosed frames bottom-to-top so every chunk is copied once (strict O(n))
  const out: string[] = [];
  for (let idx = 0; idx < stack.length; idx++) {
    if (idx > 0) out.push(stack[idx].prefix);
    const chunks = stack[idx].chunks;
    for (let j = 0; j < chunks.length; j++) {
      out.push(chunks[j]);
    }
  }
  return out.join('');
}

/**
 * Single-pass O(n) stack scanner for <s>...</s> tags.
 */
function convertStrikeTags(text: string): string {
  const lower = text.toLowerCase();
  const stack: Array<{ prefix: string; chunks: string[] }> = [{ prefix: '', chunks: [] }];
  let i = 0;

  while (i < text.length) {
    if (lower.startsWith('<s>', i)) {
      stack.push({ prefix: text.slice(i, i + 3), chunks: [] });
      i += 3;
      continue;
    }
    if (lower.startsWith('</s>', i) && stack.length > 1) {
      const frame = stack.pop()!;
      const inner = frame.chunks.join('');
      const parent = stack[stack.length - 1];
      if (stack.length === 1) {
        parent.chunks.push('~~', inner, '~~');
      } else {
        parent.chunks.push(inner);
      }
      i += 4;
      continue;
    }
    stack[stack.length - 1].chunks.push(text[i]);
    i += 1;
  }

  const out: string[] = [];
  for (let idx = 0; idx < stack.length; idx++) {
    if (idx > 0) out.push(stack[idx].prefix);
    const chunks = stack[idx].chunks;
    for (let j = 0; j < chunks.length; j++) {
      out.push(chunks[j]);
    }
  }
  return out.join('');
}

/**
 * Single-pass O(n) stack scanner for <big>...</big> tags. Handles nested
 * <big><big>...</big></big> cleanly and avoids producing **** when the inner
 * text already contains bold markers.
 */
function convertBigTags(text: string): string {
  const lower = text.toLowerCase();
  const stack: Array<{ prefix: string; chunks: string[] }> = [{ prefix: '', chunks: [] }];
  let i = 0;

  while (i < text.length) {
    if (lower.startsWith('<big>', i)) {
      stack.push({ prefix: text.slice(i, i + 5), chunks: [] });
      i += 5;
      continue;
    }
    if (lower.startsWith('</big>', i) && stack.length > 1) {
      const frame = stack.pop()!;
      const rawInner = frame.chunks.join('');
      const parent = stack[stack.length - 1];
      if (stack.length > 1) {
        // Nested <big> inside an outer <big>: flatten inner without raw tags or double bold
        parent.chunks.push(rawInner);
      } else {
        const leading = rawInner.match(/^\s*/)?.[0] ?? '';
        const trailing = rawInner.match(/\s*$/)?.[0] ?? '';
        const core = rawInner.trim();
        if (core) {
          if (core.includes('**') || core.includes("'''")) {
            parent.chunks.push(leading, core, trailing);
          } else {
            parent.chunks.push(leading, '**', core, '**', trailing);
          }
        }
      }
      i += 6;
      continue;
    }
    stack[stack.length - 1].chunks.push(text[i]);
    i += 1;
  }

  const out: string[] = [];
  for (let idx = 0; idx < stack.length; idx++) {
    if (idx > 0) out.push(stack[idx].prefix);
    const chunks = stack[idx].chunks;
    for (let j = 0; j < chunks.length; j++) {
      out.push(chunks[j]);
    }
  }
  return out.join('');
}

function convertWikitextToMarkdown(scrubbedWikitext: string, title: string): string {
  if (FULL_MARKDOWN_OVERRIDES[title]) {
    return FULL_MARKDOWN_OVERRIDES[title];
  }

  let out = scrubbedWikitext.replace(/\r\n/g, '\n');

  // Convert strikethrough tags to GFM strikethrough in linear time
  out = convertStrikeTags(out);

  // Strip layout-only HTML tags while preserving <sup>, <sub>, <small>, <<...>>, and <ERROR! ...>
  out = out.replace(/<\/?(?:center|div|span|p)(?:\s[^>]*)?>/gi, '');

  // Block-aware MediaWiki table/panel conversion BEFORE <br> -> \n so table cells keep columns intact
  out = convertWikiTables(out);

  // Convert remaining line breaks after tables and before inline tags so <big>foo<br></big> trims cleanly
  out = out.replace(/<br\s*\/?>/gi, '\n');

  // Convert File embeds to inline markdown images served from /api/media/
  out = convertFileEmbeds(out);

  // Convert MediaWiki no-space list syntax BEFORE bold/italic while preserving closed *italic* lines
  out = out.replace(/^\*([^*\s][^\n]*)$/gm, (full, rest: string) => {
    if (/^[^*]+\*(?:[.,;:!?)]*)$/.test(rest.trim())) {
      return full;
    }
    if (/^[^*]+\*(?:\s|$)/.test(rest)) {
      return full;
    }
    return `- ${rest}`;
  });
  out = out.replace(/^:([^\s])/gm, '  - $1');

  // Convert underscore and Unicode horizontal dividers to Markdown rules
  out = out.replace(
    /^[ \t]*(?:'''|\*\*)?(?:_{4,}|─{4,}|⎼{4,}|━{4,}|═{4,})(?:'''|\*\*)?[ \t]*$/gm,
    '\n---\n'
  );

  // Convert MediaWiki headings and normalize fullwidth ASCII characters in heading titles
  const convertHeading = (_m: string, hashes: string, headingText: string) =>
    `${hashes} ${normalizeFullwidth(headingText.trim())}`;
  out = out.replace(/^[ \t]*======[ \t]*(.+?)[ \t]*======[ \t]*$/gm, (_m, t: string) =>
    convertHeading(_m, '######', t)
  );
  out = out.replace(/^[ \t]*=====[ \t]*(.+?)[ \t]*=====[ \t]*$/gm, (_m, t: string) =>
    convertHeading(_m, '#####', t)
  );
  out = out.replace(/^[ \t]*====[ \t]*(.+?)[ \t]*====[ \t]*$/gm, (_m, t: string) =>
    convertHeading(_m, '####', t)
  );
  out = out.replace(/^[ \t]*===[ \t]*(.+?)[ \t]*===[ \t]*$/gm, (_m, t: string) =>
    convertHeading(_m, '###', t)
  );
  out = out.replace(/^[ \t]*==[ \t]*(.+?)[ \t]*==[ \t]*$/gm, (_m, t: string) =>
    convertHeading(_m, '##', t)
  );
  out = out.replace(/^[ \t]*=[ \t]*(.+?)[ \t]*=[ \t]*$/gm, (_m, t: string) =>
    convertHeading(_m, '#', t)
  );

  // Bold & italic wikitext (strict order: 5 quotes -> 3 quotes -> 2 quotes; drop whitespace/NBSP-only wrappers)
  out = out.replace(/'''''([\s\S]*?)'''''/g, (_m, inner: string) =>
    /^[\s\u00a0]*$/.test(inner) ? '' : `***${inner}***`
  );
  out = out.replace(/'''([\s\S]*?)'''/g, (_m, inner: string) =>
    /^[\s\u00a0]*$/.test(inner) ? '' : `**${inner}**`
  );
  out = out.replace(/''([\s\S]*?)''/g, (_m, inner: string) =>
    /^[\s\u00a0]*$/.test(inner) ? '' : `*${inner}*`
  );

  // Convert <big> tags to bold without double-wrapping already bolded spans or nesting raw tags
  out = convertBigTags(out);

  // Remove standalone whitespace/NBSP-only bold spans without touching **a** **b** pairs
  out = out.replace(/(?<=^|[\s\u00a0])\*\*[\t \u00a0]+\*\*(?=$|[\s\u00a0])/gm, '');

  // Strip redundant bold markers wrapping headings and standalone heading links
  out = out.replace(/^(#{1,6}[ \t]+)\*\*(\[\[[^\]]+\]\])\*\*$/gm, '$1$2');
  out = out.replace(/^(#{1,6}[ \t]+)\*\*([^*\n]+?)\*\*$/gm, '$1$2');

  // Collapse excessive blank lines
  out = out.replace(/\n{3,}/g, '\n\n');

  return out.trim();
}

function stripWikilinksLinear(input: string): string {
  let out = '';
  let i = 0;
  while (i < input.length) {
    if (input[i] === '[' && input[i + 1] === '[') {
      const closeIdx = input.indexOf(']]', i + 2);
      if (closeIdx === -1) {
        out += input.slice(i);
        break;
      }
      const inner = input.slice(i + 2, closeIdx);
      const pipeIdx = inner.indexOf('|');
      out += pipeIdx >= 0 ? inner.slice(pipeIdx + 1) : inner;
      i = closeIdx + 2;
      continue;
    }
    out += input[i];
    i += 1;
  }
  return out;
}

function buildSummary(markdown: string): string {
  let inFence = false;
  const lines: string[] = [];
  for (const raw of markdown.split('\n')) {
    const t = raw.trim();
    if (t.startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (
      inFence ||
      !t ||
      t.startsWith('![') ||
      t.startsWith('|') ||
      /^#{1,6}\s/.test(t) ||
      t === '---'
    ) {
      continue;
    }
    const cleaned = stripWikilinksLinear(t.replace(/^>\s?/, ''))
      .replace(/[`*]/g, '')
      .trim();
    if (cleaned) {
      lines.push(cleaned);
      if (lines.length >= 3) break;
    }
  }
  const joined = lines.join(' ');
  return joined.length > 180 ? `${joined.slice(0, 177)}...` : joined || 'No summary available.';
}

function deterministicFallbackId(title: string): string {
  return crypto.createHash('sha256').update(title).digest('hex').slice(0, 8).toUpperCase();
}

const LOCATION_SUBFILE_META: Record<
  string,
  {
    id: string;
    summary: string;
    tags: string[];
    aliases?: string[];
  }
> = {
  'Zailoe Region': {
    id: 'OBDT-WIKI-LOC-ZAILOE',
    summary:
      'Regional overview of Zailoe covering modernization, arcano-scientific technology, and diverse regional customs.',
    tags: ['location', 'zailoe', 'daeya'],
  },
  Arbanell: {
    id: 'OBDT-WIKI-LOC-ARBANELL',
    summary:
      'Public national profile of sealed Arbanell by Writa Beroff detailing its district structure and concentric Green, Grey, and Red zoning.',
    tags: ['location', 'arbanell', 'writa-beroff', 'daeya'],
  },
  'Qxituan Mountains': {
    id: 'OBDT-WIKI-LOC-QXITUAN',
    summary:
      'Mariner testimony on the mobile, dust-shrouded Qxituan Mountains, its magic-void flora, and the warring Megru and Yotema factions.',
    tags: ['location', 'qxituan', 'mobile-island', 'megru', 'yotema', 'anomaly'],
    aliases: ['Qxituan', 'Qxituan Spire-Island'],
  },
};

function splitLocationsAlphaDaeya(bodyMarkdown: string): {
  hubMarkdown: string;
  extracted: DossierEntry[];
} {
  const splitMatch = /\n##[ \t]+Alpha:\s*Daeya[ \t]*\n/.exec(bodyMarkdown);
  if (!splitMatch) {
    return { hubMarkdown: bodyMarkdown, extracted: [] };
  }

  const hubMarkdown = bodyMarkdown.slice(0, splitMatch.index).trimEnd();
  const tail = bodyMarkdown.slice(splitMatch.index + splitMatch[0].length);
  const extracted: DossierEntry[] = [];

  const sectionMatches = Array.from(tail.matchAll(/^###[ \t]+(.+?)[ \t]*$/gm));
  for (let i = 0; i < sectionMatches.length; i++) {
    const match = sectionMatches[i];
    const secTitle = match[1].trim();
    const meta = LOCATION_SUBFILE_META[secTitle];
    if (!meta) continue;

    const start = (match.index ?? 0) + match[0].length;
    const end = i + 1 < sectionMatches.length ? (sectionMatches[i + 1].index ?? tail.length) : tail.length;
    const secBody = tail
      .slice(start, end)
      .replace(/^####[ \t]+/gm, '## ')
      .trim();

    const formattedSecBody = formatMirahezeTerminalMarkdown(secTitle, secBody);
    const subEntry: DossierEntry = {
      id: meta.id,
      title: secTitle,
      source: 'MIRAHEZE',
      clearance: 1,
      category: 'Locations',
      timestamp: '[REDACTED]',
      authorNode: 'Ouroboros Database',
      summary: resolveFormattedSummary(secTitle) ?? meta.summary,
      timeline: 'Timeline Alpha, Daeya',
      bodyMarkdown: formattedSecBody,
      tags: [...meta.tags],
      media: [],
      wikiFiles: [],
    };
    if (meta.aliases) {
      subEntry.aliases = [...meta.aliases];
    }
    extracted.push(subEntry);
  }

  return { hubMarkdown, extracted };
}

export function parseMirahezeXml(xmlContent: string): DossierEntry[] {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    textNodeName: '#text',
    trimValues: false,
  });

  const parsed = parser.parse(xmlContent);
  const rawPages = parsed?.mediawiki?.page;
  if (!rawPages) {
    return [];
  }

  const pages: RawPage[] = Array.isArray(rawPages) ? rawPages : [rawPages];
  const entries: DossierEntry[] = [];

  for (const page of pages) {
    const ns = Number(page.ns ?? 0);
    if (ns !== 0) continue;

    const title = String(page.title ?? 'Untitled').trim();
    if (EXCLUDED_TITLES.has(title)) continue;

    const hasExplicitId =
      page.id !== undefined && page.id !== null && String(page.id).trim().length > 0;
    const idToken = hasExplicitId
      ? String(page.id).trim().padStart(3, '0')
      : deterministicFallbackId(title);

    const rawTextField = page.revision?.text;
    const rawWikitext =
      typeof rawTextField === 'string'
        ? rawTextField
        : typeof rawTextField?.['#text'] === 'string'
          ? rawTextField['#text']
          : '';

    const preScrubbed = applyPreScrub(title, rawWikitext);
    const wikiFiles = FULL_MARKDOWN_OVERRIDES[title] ? [] : extractWikiFiles(preScrubbed);
    const rawMarkdown = convertWikitextToMarkdown(preScrubbed, title);
    const copyEditedMarkdown = applyCopyEdits(title, rawMarkdown);

    let bodyMarkdown = copyEditedMarkdown;
    let extractedLocationEntries: DossierEntry[] = [];
    if (title === 'Locations') {
      const splitResult = splitLocationsAlphaDaeya(copyEditedMarkdown);
      bodyMarkdown = splitResult.hubMarkdown;
      extractedLocationEntries = splitResult.extracted;
    }

    const category = inferCategory(title);
    const clearance = inferClearance(title, preScrubbed);
    const authorNode = resolveAuthorNode(title);
    const aliases = resolveAliases(title);

    const displayTitle = resolveDisplayTitle(title);
    bodyMarkdown = formatMirahezeTerminalMarkdown(displayTitle, bodyMarkdown);

    const entry: DossierEntry = {
      id: title === 'OFFLINE' ? 'Ouroboros Database' : `OBDT-WIKI-${idToken}`,
      title: displayTitle,
      source: 'MIRAHEZE',
      clearance,
      category,
      timestamp: '[REDACTED]',
      authorNode,
      summary: resolveFormattedSummary(displayTitle) ?? buildSummary(bodyMarkdown),
      bodyMarkdown,
      tags: [category.toLowerCase()],
      media: [],
      wikiFiles,
    };
    if (aliases) {
      entry.aliases = aliases;
    }

    entries.push(entry);
    if (extractedLocationEntries.length > 0) {
      entries.push(...extractedLocationEntries);
    }
  }

  return entries;
}
