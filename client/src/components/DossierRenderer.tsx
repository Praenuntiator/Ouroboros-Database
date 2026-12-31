import React from 'react';
import { ChevronRight, Lock } from 'lucide-react';
import {
  getClearanceName,
  OUROBOROS_CATEGORIES,
  type ClearanceLevel,
  type DossierEntry,
} from '../types/clearance';
import {
  cleanDisplayLabel,
  slugifyHeading,
  splitTargetAndAnchor,
} from '../utils/dossierText';
import type { LightboxImage } from './ImageLightbox';
import { resolveMediaUrl } from '../services/archiveClient';

const HUB_SET = new Set<string>(OUROBOROS_CATEGORIES);

const HEADING_RE = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/;
const FENCE_RE = /^[ \t]*(`{3,}|~{3,})(.*)$/;
const HR_RE = /^(?:---+|\*\*\*+|___+|─{3,}|━{3,}|═{3,})$/;
const IMG_RE = /^!\[([^\]]*)\]\(([^)]+)\)$/;
const TABLE_DELIM_RE = /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/;
const TABLE_DELIM_SINGLE_RE = /^\s*\|\s*:?-{3,}:?\s*\|\s*$/;

interface ListItemParsed {
  kind: 'ul' | 'ol';
  indent: number;
  text: string;
}

interface ListTreeNode {
  kind: 'ul' | 'ol';
  text: string;
  children: ListTreeNode[];
}

function matchListLine(line: string): ListItemParsed | null {
  const ordered = /^([ \t]*)(\d+)[.)][ \t]+(.+)$/.exec(line);
  if (ordered) {
    return {
      kind: 'ol',
      indent: ordered[1].replace(/\t/g, '  ').length,
      text: ordered[3].trim(),
    };
  }

  const unordered = /^([ \t]*)[-*+][ \t]+(.+)$/.exec(line);
  if (unordered) {
    return {
      kind: 'ul',
      indent: unordered[1].replace(/\t/g, '  ').length,
      text: unordered[2].trim(),
    };
  }

  // Fallback for MediaWiki *no-space bullets while preserving closed *italic* lines
  const noSpaceStar = /^([ \t]*)\*([^*\s].*)$/.exec(line);
  if (noSpaceStar) {
    const rest = noSpaceStar[2].trim();
    const isClosedItalicLine =
      /^[^*]+\*(?:[.,;:!?)]*)$/.test(rest) || /^[^*]+\*\s/.test(rest);
    if (!isClosedItalicLine) {
      return {
        kind: 'ul',
        indent: noSpaceStar[1].replace(/\t/g, '  ').length,
        text: rest,
      };
    }
  }

  return null;
}

function buildListTree(items: ListItemParsed[]): ListTreeNode[] {
  const roots: ListTreeNode[] = [];
  const stack: Array<{ indent: number; node: ListTreeNode }> = [];

  for (const item of items) {
    const node: ListTreeNode = { kind: item.kind, text: item.text, children: [] };
    while (stack.length > 0 && stack[stack.length - 1].indent >= item.indent) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(node);
    } else {
      stack[stack.length - 1].node.children.push(node);
    }
    stack.push({ indent: item.indent, node });
  }

  return roots;
}

function splitTableRow(rawLine: string): string[] {
  let line = rawLine.trim();
  if (line.startsWith('|')) line = line.slice(1);
  if (line.endsWith('|') && !line.endsWith('\\|')) line = line.slice(0, -1);

  const cells: string[] = [];
  let current = '';
  let wikiDepth = 0;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '\\' && line[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (line[i] === '[' && line[i + 1] === '[') {
      wikiDepth += 1;
      current += '[[';
      i += 1;
      continue;
    }
    if (line[i] === ']' && line[i + 1] === ']' && wikiDepth > 0) {
      wikiDepth -= 1;
      current += ']]';
      i += 1;
      continue;
    }
    if (line[i] === '|' && wikiDepth === 0) {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += line[i];
  }
  cells.push(current.trim());
  return cells;
}

function isTableStart(lines: string[], idx: number): boolean {
  if (idx + 1 >= lines.length) return false;
  const header = lines[idx].trim();
  const delim = lines[idx + 1].trim();
  if (!header.includes('|')) return false;
  return TABLE_DELIM_RE.test(delim) || TABLE_DELIM_SINGLE_RE.test(delim);
}

interface DossierRendererProps {
  entry: DossierEntry;
  allEntries: DossierEntry[];
  subHubIds?: string[];
  clearance: ClearanceLevel;
  resolveEntry: (rawTarget: string) => DossierEntry | null;
  onOpenEntry: (idOrTitle: string, section?: string) => void;
  onOpenLightbox: (image: LightboxImage) => void;
}

export function DossierRenderer({
  entry,
  allEntries,
  subHubIds,
  clearance,
  resolveEntry,
  onOpenEntry,
  onOpenLightbox,
}: DossierRendererProps) {
  if (entry.locked) {
    return (
      <div className="locked-panel" role="alert">
        <Lock size={22} style={{ marginBottom: '10px', color: 'var(--text-secondary)' }} />
        <div
          style={{
            fontSize: '14px',
            fontWeight: 700,
            color: 'var(--accent)',
            letterSpacing: '0.12em',
          }}
        >
          ACCESS DENIED
        </div>
        <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '8px' }}>
          THIS RECORD REQUIRES{' '}
          <strong style={{ color: 'var(--accent)' }}>
            {getClearanceName(entry.clearance).toUpperCase()}
          </strong>{' '}
          CLEARANCE.
        </div>
        <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '6px' }}>
          ELEVATE TERMINAL CLEARANCE VIA THE TELEMETRY BAR OR COMMAND SHELL (&quot;auth{' '}
          {getClearanceName(entry.clearance)}&quot;).
        </div>
      </div>
    );
  }

  const isOffline = entry.id === 'Ouroboros Database' || entry.title === 'OFFLINE';
  const subHubIdSet = new Set<string>(subHubIds ?? []);
  const usedSlugs = new Set<string>();
  const inlineLinkedIds = new Set<string>();
  const embeddedImageUrls = new Set<string>();

  const nextSlug = (rawHeading: string): string => {
    const base = slugifyHeading(rawHeading);
    let slug = base;
    let suffix = 2;
    while (usedSlugs.has(slug)) {
      slug = `${base}-${suffix}`;
      suffix += 1;
    }
    usedSlugs.add(slug);
    return slug;
  };

  const countDescendantFiles = (hubId: string): number => {
    const childrenByParent = new Map<string, DossierEntry[]>();
    for (const e of allEntries) {
      if (!e.parentHubId || e.id === e.parentHubId) continue;
      let list = childrenByParent.get(e.parentHubId);
      if (!list) {
        list = [];
        childrenByParent.set(e.parentHubId, list);
      }
      list.push(e);
    }
    const visited = new Set<string>([hubId]);
    const queue = [...(childrenByParent.get(hubId) ?? [])];
    let count = 0;
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (visited.has(curr.id)) continue;
      visited.add(curr.id);
      if (!isSubHubEntry(curr)) {
        count += 1;
      }
      const next = childrenByParent.get(curr.id);
      if (next) queue.push(...next);
    }
    return count;
  };

  const isSubHubEntry = (e: DossierEntry | null | undefined): boolean =>
    Boolean(
      e &&
        (subHubIdSet.has(e.id) ||
          (e.isHub && e.parentHubId && e.parentHubId !== 'Ouroboros Database'))
    );

  const countCategoryFiles = (catTitle: string): number =>
    allEntries.filter(
      (e) =>
        e.category.toLowerCase() === catTitle.toLowerCase() &&
        e.id !== 'Ouroboros Database' &&
        e.title.trim().toLowerCase() !== catTitle.toLowerCase() &&
        e.title !== 'OFFLINE' &&
        !isSubHubEntry(e)
    ).length;

  const navigateWikiLink = (rawTarget: string, resolved: DossierEntry | null) => {
    const { anchor } = splitTargetAndAnchor(rawTarget);
    if (resolved) {
      onOpenEntry(resolved.id, anchor);
    } else if (anchor && !splitTargetAndAnchor(rawTarget).target) {
      onOpenEntry('', anchor);
    }
  };

  const renderLinkBox = (
    key: string,
    rawTarget: string,
    rawLabel?: string,
    isOfflineHubList = false
  ) => {
    const resolved = resolveEntry(rawTarget);
    const { target } = splitTargetAndAnchor(rawTarget);
    const display = cleanDisplayLabel(rawLabel ?? target ?? rawTarget);
    const isHubLink = HUB_SET.has(resolved?.title ?? display);
    const hubCount =
      isOfflineHubList && isHubLink ? countCategoryFiles(resolved?.title ?? display) : null;
    const subHubLink = isSubHubEntry(resolved);
    const subHubCount = resolved && subHubLink ? countDescendantFiles(resolved.id) : 0;

    if (!resolved) {
      return (
        <button
          key={key}
          type="button"
          disabled
          className="term-link-box term-link-box--unarchived"
          title="Record unarchived"
        >
          <span>{display}</span>
          <span className="term-badge">UNARCHIVED</span>
        </button>
      );
    }

    inlineLinkedIds.add(resolved.id);

    return (
      <button
        key={key}
        type="button"
        onClick={() => navigateWikiLink(rawTarget, resolved)}
        className={`term-link-box${resolved.locked ? ' term-link-box--locked' : ''}`}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
          {resolved.locked && <Lock size={12} color="var(--text-muted)" />}
          <span
            className="mono-glyph"
            style={{
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            }}
          >
            {display}
          </span>
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {hubCount !== null ? (
            <span className="term-badge">{hubCount} {hubCount === 1 ? 'FILE' : 'FILES'}</span>
          ) : subHubLink && !resolved.locked ? (
            <span className="term-badge">
              {subHubCount > 0
                ? `SUB-HUB · ${subHubCount} ${subHubCount === 1 ? 'FILE' : 'FILES'}`
                : 'SUB-HUB'}
            </span>
          ) : (
            <span className="term-badge">
              {resolved.locked ? 'LOCKED · ' : ''}
              {getClearanceName(resolved.clearance).toUpperCase()}
            </span>
          )}
          <ChevronRight size={12} color="var(--text-muted)" />
        </span>
      </button>
    );
  };

  const renderInline = (text: string, depth = 0): React.ReactNode[] => {
    if (!text) return [];
    if (depth > 6) return [text];

    const parts: React.ReactNode[] = [];
    const tokenRe =
      /(\|\|INNER_OUROBOROS:[\s\S]*?\|\||\[\[[^\]]+\]\]|`[^`]+`|<(sup|sub|small)>([\s\S]*?)<\/\2>|<ERROR![^>]*>|\*\*\*[^*\n]+?\*\*\*|\*\*[^*\n]+?\*\*|~~[^~\n]+?~~|\*[^*\n]+?\*)/gi;

    let last = 0;
    let match: RegExpExecArray | null;
    let tokenIdx = 0;

    while ((match = tokenRe.exec(text)) !== null) {
      if (match.index > last) {
        parts.push(text.slice(last, match.index));
      }
      const token = match[0];
      const key = `in-${depth}-${tokenIdx++}-${match.index}`;

      if (token.startsWith('||INNER_OUROBOROS:') && token.endsWith('||')) {
        const inner = token.slice('||INNER_OUROBOROS:'.length, -2).trim();
        if (clearance < 4) {
          parts.push(
            <span key={key} className="redacted-inline">
              [REDACTED — INNER OUROBOROS CLEARANCE REQUIRED]
            </span>
          );
        } else {
          parts.push(
            <span key={key} className="declassified-inline">
              <strong style={{ color: 'var(--accent)' }}>[DECLASSIFIED] </strong>
              {renderInline(inner, depth + 1)}
            </span>
          );
        }
      } else if (token.startsWith('[[')) {
        const inner = token.slice(2, -2);
        const pipeIdx = inner.indexOf('|');
        const rawTarget = (pipeIdx >= 0 ? inner.slice(0, pipeIdx) : inner).trim();
        const rawLabel = pipeIdx >= 0 ? inner.slice(pipeIdx + 1).trim() : undefined;
        const { target, anchor } = splitTargetAndAnchor(rawTarget);
        const display = cleanDisplayLabel(rawLabel ?? (target || anchor || rawTarget));
        const resolved = resolveEntry(rawTarget);
        const isSamePageAnchor = !target && Boolean(anchor);
        const canNavigate = Boolean(resolved) || isSamePageAnchor;

        parts.push(
          <button
            key={key}
            type="button"
            disabled={!canNavigate}
            onClick={() => navigateWikiLink(rawTarget, resolved)}
            title={
              resolved
                ? `Open dossier: ${resolved.title}${anchor ? ` (#${anchor})` : ''}`
                : isSamePageAnchor
                  ? `Jump to section: ${anchor}`
                  : 'Record unarchived'
            }
            className={`term-inline-link${canNavigate ? '' : ' term-inline-link--unarchived'}`}
          >
            {display}
          </button>
        );
      } else if (token.startsWith('`')) {
        parts.push(
          <code key={key} className="dossier-inline-code">
            {token.slice(1, -1)}
          </code>
        );
      } else if (match[2]) {
        const tag = match[2].toLowerCase();
        const inner = match[3] ?? '';
        if (tag === 'sup') {
          parts.push(<sup key={key}>{renderInline(inner, depth + 1)}</sup>);
        } else if (tag === 'sub') {
          parts.push(<sub key={key}>{renderInline(inner, depth + 1)}</sub>);
        } else {
          parts.push(
            <small key={key} style={{ color: 'var(--text-secondary)', fontSize: '11px' }}>
              {renderInline(inner, depth + 1)}
            </small>
          );
        }
      } else if (/^<ERROR!/i.test(token)) {
        parts.push(
          <span key={key} className="term-alert-chip">
            {token}
          </span>
        );
      } else if (token.startsWith('***')) {
        parts.push(
          <strong key={key} style={{ color: 'var(--accent)', fontWeight: 700 }}>
            <em style={{ fontStyle: 'italic' }}>{renderInline(token.slice(3, -3), depth + 1)}</em>
          </strong>
        );
      } else if (token.startsWith('**')) {
        parts.push(
          <strong key={key} style={{ color: 'var(--accent)', fontWeight: 700 }}>
            {renderInline(token.slice(2, -2), depth + 1)}
          </strong>
        );
      } else if (token.startsWith('~~')) {
        parts.push(
          <del key={key} className="dossier-del">
            {renderInline(token.slice(2, -2), depth + 1)}
          </del>
        );
      } else if (token.startsWith('*')) {
        parts.push(
          <em key={key} style={{ color: 'var(--text-secondary)', fontStyle: 'italic' }}>
            {renderInline(token.slice(1, -1), depth + 1)}
          </em>
        );
      }

      last = tokenRe.lastIndex;
    }

    if (last < text.length) {
      parts.push(text.slice(last));
    }

    return parts;
  };

  const renderListNodes = (nodes: ListTreeNode[], keyPrefix: string): React.ReactNode => {
    if (nodes.length === 0) return null;
    const listKind = nodes[0].kind;
    const ListTag = listKind === 'ol' ? 'ol' : 'ul';

    return (
      <ListTag className="dossier-list" key={keyPrefix}>
        {nodes.map((node, idx) => (
          <li key={`${keyPrefix}-li-${idx}`}>
            <span>{renderInline(node.text)}</span>
            {node.children.length > 0 && renderListNodes(node.children, `${keyPrefix}-sub-${idx}`)}
          </li>
        ))}
      </ListTag>
    );
  };

  const renderBlocks = (markdown: string, keyPrefix: string): React.ReactNode[] => {
    const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
    const elements: React.ReactNode[] = [];
    let i = 0;

    while (i < lines.length) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();
      const key = `${keyPrefix}-${i}`;

      if (!trimmed) {
        i += 1;
        continue;
      }

      // 1. Fenced code block
      const fenceMatch = FENCE_RE.exec(rawLine);
      if (fenceMatch && !(fenceMatch[1][0] === '`' && fenceMatch[2].includes('`'))) {
        const fenceChar = fenceMatch[1][0];
        const fenceLen = fenceMatch[1].length;
        const codeLines: string[] = [];
        i += 1;
        while (i < lines.length) {
          const closeMatch = FENCE_RE.exec(lines[i]);
          if (
            closeMatch &&
            closeMatch[1][0] === fenceChar &&
            closeMatch[1].length >= fenceLen &&
            closeMatch[2].trim() === ''
          ) {
            i += 1;
            break;
          }
          codeLines.push(lines[i]);
          i += 1;
        }
        elements.push(
          <pre key={key} className="dossier-code-block">
            <code>{codeLines.join('\n')}</code>
          </pre>
        );
        continue;
      }

      // 2. Block-level ||INNER_OUROBOROS:...||
      if (trimmed.startsWith('||INNER_OUROBOROS:')) {
        const collected: string[] = [];
        const afterOpen = trimmed.slice('||INNER_OUROBOROS:'.length);
        const sameLineClose = afterOpen.lastIndexOf('||');
        if (sameLineClose !== -1) {
          collected.push(afterOpen.slice(0, sameLineClose));
          i += 1;
        } else {
          collected.push(afterOpen);
          i += 1;
          while (i < lines.length) {
            const closeIdx = lines[i].indexOf('||');
            if (closeIdx !== -1) {
              collected.push(lines[i].slice(0, closeIdx));
              i += 1;
              break;
            }
            collected.push(lines[i]);
            i += 1;
          }
        }
        const innerMd = collected.join('\n').trim();
        if (clearance < 4) {
          elements.push(
            <div key={key} className="redacted-block">
              [REDACTED — INNER OUROBOROS CLEARANCE REQUIRED]
            </div>
          );
        } else {
          elements.push(
            <div key={key} className="declassified-block">
              <div className="declassified-label">DECLASSIFIED · INNER OUROBOROS</div>
              {renderBlocks(innerMd, `${key}-inner`)}
            </div>
          );
        }
        continue;
      }

      // 3. Horizontal rule (---, ***, ___, ____, Unicode lines)
      if (HR_RE.test(trimmed)) {
        elements.push(<hr key={key} className="dossier-hr" />);
        i += 1;
        continue;
      }

      // 4. Headings #..######
      const headingMatch = HEADING_RE.exec(trimmed);
      if (headingMatch) {
        const level = headingMatch[1].length;
        const content = headingMatch[2].trim();
        const slug = nextSlug(content);

        if (level === 2) {
          const unwrapped = content.replace(/^\*\*(\[\[[^\]]+\]\])\*\*$/, '$1');
          const linkOnly = /^\[\[([^\]]+)\]\]$/.exec(unwrapped);
          if (linkOnly) {
            const pipeIdx = linkOnly[1].indexOf('|');
            const rawTarget = (pipeIdx >= 0 ? linkOnly[1].slice(0, pipeIdx) : linkOnly[1]).trim();
            const rawLabel = pipeIdx >= 0 ? linkOnly[1].slice(pipeIdx + 1).trim() : undefined;
            const resolved = resolveEntry(rawTarget);
            if (resolved) inlineLinkedIds.add(resolved.id);
            const display = cleanDisplayLabel(rawLabel ?? splitTargetAndAnchor(rawTarget).target);
            elements.push(
              <h2 key={key} id={slug} className="term-section-heading-wrap">
                <button
                  type="button"
                  disabled={!resolved}
                  onClick={() => navigateWikiLink(rawTarget, resolved)}
                  className="term-section-box"
                >
                  <span>{display}</span>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                    {!resolved && <span className="term-badge">UNARCHIVED</span>}
                    <ChevronRight size={13} color="var(--text-muted)" />
                  </span>
                </button>
              </h2>
            );
          } else {
            elements.push(
              <h2 key={key} id={slug} className="term-section-box">
                <span>{renderInline(content.replace(/:$/, ''))}</span>
              </h2>
            );
          }
          i += 1;
          continue;
        }

        if (level === 3) {
          const unwrapped = content.replace(/^\*\*(\[\[[^\]]+\]\])\*\*$/, '$1');
          const linkOnly = /^\[\[([^\]]+)\]\]$/.exec(unwrapped);
          if (linkOnly) {
            const pipeIdx = linkOnly[1].indexOf('|');
            const rawTarget = (pipeIdx >= 0 ? linkOnly[1].slice(0, pipeIdx) : linkOnly[1]).trim();
            const rawLabel = pipeIdx >= 0 ? linkOnly[1].slice(pipeIdx + 1).trim() : undefined;
            elements.push(
              <div key={key} id={slug}>
                {renderLinkBox(`${key}-link`, rawTarget, rawLabel, isOffline)}
              </div>
            );
          } else {
            elements.push(
              <h3 key={key} id={slug} className="term-sub-label">
                {renderInline(content)}
              </h3>
            );
          }
          i += 1;
          continue;
        }

        if (level === 1) {
          elements.push(
            <h2 key={key} id={slug} className="term-section-box">
              <span>{renderInline(content)}</span>
            </h2>
          );
        } else if (level === 4) {
          elements.push(
            <h4 key={key} id={slug} className="term-h4">
              {renderInline(content)}
            </h4>
          );
        } else if (level === 5) {
          elements.push(
            <h5 key={key} id={slug} className="term-h5">
              {renderInline(content)}
            </h5>
          );
        } else {
          elements.push(
            <h6 key={key} id={slug} className="term-h6">
              {renderInline(content)}
            </h6>
          );
        }
        i += 1;
        continue;
      }

      // 5. Standalone [[X]] or **[[X]]** link lines -> boxed navigation card
      const unwrappedLine = trimmed.replace(/^\*\*(\[\[[^\]]+\]\])\*\*$/, '$1');
      const standaloneLink = /^\[\[([^\]]+)\]\]$/.exec(unwrappedLine);
      if (standaloneLink) {
        const pipeIdx = standaloneLink[1].indexOf('|');
        const rawTarget = (
          pipeIdx >= 0 ? standaloneLink[1].slice(0, pipeIdx) : standaloneLink[1]
        ).trim();
        const rawLabel = pipeIdx >= 0 ? standaloneLink[1].slice(pipeIdx + 1).trim() : undefined;
        elements.push(renderLinkBox(key, rawTarget, rawLabel, isOffline));
        i += 1;
        continue;
      }

      // 6. Framed image line ![caption](url)
      const imgMatch = IMG_RE.exec(trimmed);
      if (imgMatch) {
        const rawCaption = imgMatch[1].trim();
        const rawUrl = imgMatch[2].trim();
        const imgUrl = resolveMediaUrl(rawUrl);
        const caption = rawCaption || 'Archive Plate';
        embeddedImageUrls.add(rawUrl);
        embeddedImageUrls.add(imgUrl);

        elements.push(
          <figure
            key={key}
            className={`dossier-figure${isOffline ? ' dossier-figure--centered' : ''}`}
          >
            <button
              type="button"
              className="dossier-figure-btn"
              onClick={() => onOpenLightbox({ src: imgUrl, alt: caption, caption })}
              aria-label={`Inspect image: ${caption}`}
            >
              <img src={imgUrl} alt={caption} className="dossier-figure-img" />
            </button>
            <figcaption className="dossier-figcaption">{caption}</figcaption>
          </figure>
        );
        i += 1;
        continue;
      }

      // 7. GFM Markdown Table
      if (isTableStart(lines, i)) {
        const headers = splitTableRow(lines[i]);
        i += 2; // skip header + separator
        const bodyRows: string[][] = [];
        while (i < lines.length) {
          const rowLine = lines[i].trim();
          if (!rowLine || !rowLine.includes('|')) break;
          bodyRows.push(splitTableRow(rowLine));
          i += 1;
        }
        const colCount = Math.max(headers.length, ...bodyRows.map((r) => r.length));
        const padRow = (cells: string[]) => {
          const next = [...cells];
          while (next.length < colCount) next.push('');
          return next;
        };
        const paddedHeaders = padRow(headers);

        elements.push(
          <div key={key} className="table-scroll-wrap">
            <table className="dossier-table">
              <thead>
                <tr>
                  {paddedHeaders.map((cell, cIdx) => (
                    <th key={`${key}-th-${cIdx}`} scope="col">
                      {renderInline(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={`${key}-tr-${rIdx}`}>
                    {padRow(row).map((cell, cIdx) => (
                      <td key={`${key}-td-${rIdx}-${cIdx}`}>{renderInline(cell)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
        continue;
      }

      // 8. Blockquotes (> ...)
      if (trimmed.startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i].trim().startsWith('>')) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        elements.push(
          <blockquote key={key} className="dossier-blockquote">
            {quoteLines.map((ql, qIdx) =>
              ql.trim() ? (
                <p key={`${key}-q-${qIdx}`}>{renderInline(ql)}</p>
              ) : (
                <div key={`${key}-q-${qIdx}`} style={{ height: '6px' }} />
              )
            )}
          </blockquote>
        );
        continue;
      }

      // 9. Lists (ul / ol / nested / *no-space fallback)
      const firstList = matchListLine(rawLine);
      if (firstList) {
        const items: ListItemParsed[] = [firstList];
        i += 1;
        while (i < lines.length) {
          const nextMatch = matchListLine(lines[i]);
          if (nextMatch) {
            items.push(nextMatch);
            i += 1;
            continue;
          }
          // Allow single blank line between nested/adjacent list items
          if (!lines[i].trim() && i + 1 < lines.length && matchListLine(lines[i + 1])) {
            i += 1;
            continue;
          }
          break;
        }
        const tree = buildListTree(items);
        elements.push(renderListNodes(tree, key));
        continue;
      }

      // 10. Regular prose paragraph
      elements.push(
        <p key={key} className="dossier-paragraph">
          {renderInline(rawLine)}
        </p>
      );
      i += 1;
    }

    return elements;
  };

  const renderedBody = renderBlocks(entry.bodyMarkdown, 'body');

  const childSubHubs =
    entry.isHub && !isOffline
      ? allEntries.filter(
          (e) =>
            e.isHub &&
            e.parentHubId === entry.id &&
            e.id !== entry.id &&
            !inlineLinkedIds.has(e.id)
        )
      : [];

  const hubEntries =
    HUB_SET.has(entry.title)
      ? allEntries.filter(
          (e) =>
            e.category.toLowerCase() === entry.title.toLowerCase() &&
            e.id !== entry.id &&
            e.id !== 'Ouroboros Database' &&
            e.title !== 'OFFLINE' &&
            !isSubHubEntry(e) &&
            !e.isHub &&
            !inlineLinkedIds.has(e.id) &&
            !(e.parentHubId && subHubIdSet.has(e.parentHubId))
        )
      : entry.isHub && !isOffline
        ? allEntries.filter(
            (e) =>
              e.parentHubId === entry.id &&
              !isSubHubEntry(e) &&
              !e.isHub &&
              e.id !== entry.id &&
              !inlineLinkedIds.has(e.id)
          )
        : [];

  const extraImages = entry.media.filter(
    (m) => m.type === 'image' && !embeddedImageUrls.has(m.url)
  );

  const incidents = entry.incidents ?? [];

  return (
    <div className="dossier-prose">
      {renderedBody}

      {incidents.length > 0 && (
        <section style={{ marginTop: '20px' }} aria-label="Logged incidents">
          <h2 className="term-section-box">
            <span>LOGGED INCIDENTS</span>
            <span className="term-badge">{incidents.length}</span>
          </h2>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {incidents.map((inc, idx) => {
              const linked = inc.refId ? resolveEntry(inc.refId) : null;
              return (
                <div
                  key={`inc-${idx}`}
                  style={{
                    border: '1px solid var(--border-subtle)',
                    background: 'var(--bg-panel)',
                    padding: '9px 12px',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong style={{ color: 'var(--accent)', fontSize: '12px' }}>{inc.title}</strong>
                    <span className="term-badge">{inc.date || '[REDACTED]'}</span>
                  </div>
                  <p className="dossier-paragraph" style={{ marginTop: '4px', fontSize: '12px' }}>
                    {renderInline(inc.summary)}
                  </p>
                  {linked && (
                    <button
                      type="button"
                      className="term-inline-link"
                      style={{ fontSize: '11px', marginTop: '4px' }}
                      onClick={() => onOpenEntry(linked.id)}
                    >
                      REF: {linked.title} ({linked.id})
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {childSubHubs.length > 0 && (
        <section style={{ marginTop: '18px' }} aria-label={`${entry.title} sub-hubs`}>
          <h2 className="term-section-box">
            <span>SUB-HUBS — {entry.title}</span>
            <span className="term-badge">{childSubHubs.length} {childSubHubs.length === 1 ? 'SUB-HUB' : 'SUB-HUBS'}</span>
          </h2>
          <div>
            {childSubHubs.map((sh) => renderLinkBox(`subhub-${sh.id}`, sh.id, sh.title))}
          </div>
        </section>
      )}

      {hubEntries.length > 0 && (
        <section style={{ marginTop: '18px' }} aria-label={`${entry.title} indexed files`}>
          <h2 className="term-section-box">
            <span>
              {inlineLinkedIds.size > 0
                ? `ADDITIONAL FILES — ${entry.title}`
                : `INDEXED FILES — ${entry.title}`}
            </span>
            <span className="term-badge">{hubEntries.length} {hubEntries.length === 1 ? 'FILE' : 'FILES'}</span>
          </h2>
          <div>
            {hubEntries.map((item) => renderLinkBox(`hub-${item.id}`, item.id, item.title))}
          </div>
        </section>
      )}

      {extraImages.length > 0 && (
        <section style={{ marginTop: '18px' }} aria-label="Attached optical plates">
          <h2 className="term-section-box">
            <span>ATTACHED OPTICAL PLATES</span>
            <span className="term-badge">{extraImages.length}</span>
          </h2>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            {extraImages.map((img) => {
              const resolvedUrl = resolveMediaUrl(img.url);
              return (
                <figure key={img.id} className="dossier-figure">
                  <button
                    type="button"
                    className="dossier-figure-btn"
                    onClick={() =>
                      onOpenLightbox({
                        src: resolvedUrl,
                        alt: img.title || 'Archive Plate',
                        caption: img.title || 'Archive Plate',
                      })
                    }
                    aria-label={`Inspect image: ${img.title || 'Archive Plate'}`}
                  >
                    <img
                      src={resolvedUrl}
                      alt={img.title || 'Archive Plate'}
                      className="dossier-figure-img"
                    />
                  </button>
                  <figcaption className="dossier-figcaption">
                    {img.title || 'Archive Plate'}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
