import type { ClearanceLevel, DossierSection } from '../types/clearance';

/**
 * Splits a wiki-link target into page target and optional section anchor.
 * Preserves a leading '#' (e.g. "#005 TESTLOG 1") while splitting subsequent "#Section".
 */
export function splitTargetAndAnchor(rawTarget: string): { target: string; anchor?: string } {
  const trimmed = rawTarget.trim();
  if (!trimmed) return { target: '' };
  let parenDepth = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '(') {
      parenDepth += 1;
    } else if (ch === ')' && parenDepth > 0) {
      parenDepth -= 1;
    } else if (ch === '#' && i > 0 && parenDepth === 0) {
      const target = trimmed.slice(0, i).trim();
      const anchor = trimmed.slice(i + 1).trim();
      return { target, anchor: anchor || undefined };
    }
  }
  return { target: trimmed };
}

/**
 * Mirrors server/src/services/store.ts unwrapInlineFormatting so heading anchors match 1:1.
 */
export function unwrapInlineFormatting(raw: string): string {
  return raw
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, '$2')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/\*\*\*|\*\*|\*|~~|`/g, '')
    .trim();
}

/**
 * Mirrors server/src/services/store.ts slugifyHeading so TOC & [[Page#Section]] anchors match 1:1.
 */
export function slugifyHeading(raw: string): string {
  const cleaned = unwrapInlineFormatting(raw);
  const slug = cleaned
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'section';
}

export function cleanDisplayLabel(rawLabel: string): string {
  return rawLabel
    .replace(/\*\*\*/g, '')
    .replace(/\*\*/g, '')
    .replace(/\*/g, '')
    .replace(/~~/g, '')
    .replace(/_/g, ' ')
    .trim();
}

const HEADING_RE = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;

/**
 * Client-side fallback for extracting sections if an entry payload lacks precomputed sections.
 */
export function extractSectionsFallback(
  markdown: string,
  userClearance: ClearanceLevel
): DossierSection[] {
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  const sections: DossierSection[] = [];
  const used = new Set<string>();
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let inInner = false;

  for (const line of lines) {
    const fm = FENCE_RE.exec(line);
    if (fm) {
      const marker = fm[1];
      const ch = marker[0] as '`' | '~';
      const rest = fm[2];
      if (fenceChar === null) {
        if (!(ch === '`' && rest.includes('`'))) {
          fenceChar = ch;
          fenceLen = marker.length;
          continue;
        }
      } else if (ch === fenceChar && marker.length >= fenceLen && rest.trim() === '') {
        fenceChar = null;
        fenceLen = 0;
        continue;
      }
    }
    if (fenceChar !== null) continue;

    let visible = '';
    let pos = 0;
    while (pos < line.length) {
      if (!inInner) {
        const openIdx = line.indexOf('||INNER_OUROBOROS:', pos);
        if (openIdx === -1) {
          visible += line.slice(pos);
          break;
        }
        visible += line.slice(pos, openIdx);
        inInner = true;
        const closeIdx = line.indexOf('||', openIdx + '||INNER_OUROBOROS:'.length);
        if (closeIdx === -1) {
          if (userClearance >= 4) visible += line.slice(openIdx + '||INNER_OUROBOROS:'.length);
          break;
        }
        if (userClearance >= 4) {
          visible += line.slice(openIdx + '||INNER_OUROBOROS:'.length, closeIdx);
        }
        inInner = false;
        pos = closeIdx + 2;
      } else {
        const closeIdx = line.indexOf('||', pos);
        if (closeIdx === -1) {
          if (userClearance >= 4) visible += line.slice(pos);
          break;
        }
        if (userClearance >= 4) visible += line.slice(pos, closeIdx);
        inInner = false;
        pos = closeIdx + 2;
      }
    }

    const trimmed = visible.trim();
    const match = HEADING_RE.exec(trimmed);
    if (!match) continue;
    const level = match[1].length;
    const title = unwrapInlineFormatting(match[2]);
    if (!title) continue;
    const base = slugifyHeading(title);
    let slug = base;
    let suffix = 2;
    while (used.has(slug)) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }
    used.add(slug);
    sections.push({ id: slug, title, level });
  }

  return sections;
}

export function formatTimeSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}
