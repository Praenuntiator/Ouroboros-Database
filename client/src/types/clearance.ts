export type SourceType = 'MIRAHEZE' | 'DISCORD' | 'LOCAL';
export type ClearanceLevel = 1 | 2 | 3 | 4 | 5;
export type ClearanceName =
  | 'Administrator'
  | 'Inner Ouroboros'
  | 'Outer Ouroboros'
  | 'Member'
  | 'Visitor';

export const CLEARANCE_NAMES: Record<ClearanceLevel, ClearanceName> = {
  1: 'Visitor',
  2: 'Member',
  3: 'Outer Ouroboros',
  4: 'Inner Ouroboros',
  5: 'Administrator',
};

export const OUROBOROS_CATEGORIES = [
  'Incidents',
  'Communications',
  'Entities',
  'Factions',
  'Locations',
  'Systems',
  'Particulars',
] as const;

export type OuroborosCategory = (typeof OUROBOROS_CATEGORIES)[number];
export type CategoryFilter = 'ALL' | OuroborosCategory;

export const TIMELINE_GROUP_ORDER = [
  'ALPHA//OMEGA',
  'ALPHA//OMEGA · Alpha:Daeya',
  'Culzenia (Sanctogae)',
  'Dominion of Pinzhao (2044)',
  'Times Fallen (2024)',
  'Extraplanar',
  'Mythos',
  'Jyorvn',
  'Extra-Cyclic & Inter-Cyclic',
] as const;

export interface ClearanceTier {
  level: ClearanceLevel;
  name: ClearanceName;
  code: string;
}

// Ordered from top to bottom as requested
export const CLEARANCE_TIERS: ClearanceTier[] = [
  { level: 5, name: 'Administrator', code: 'L5' },
  { level: 4, name: 'Inner Ouroboros', code: 'L4' },
  { level: 3, name: 'Outer Ouroboros', code: 'L3' },
  { level: 2, name: 'Member', code: 'L2' },
  { level: 1, name: 'Visitor', code: 'L1' },
];

export function getClearanceName(level: ClearanceLevel): ClearanceName {
  return CLEARANCE_TIERS.find((t) => t.level === level)?.name ?? 'Visitor';
}

export function parseClearanceInput(input: string): ClearanceLevel | null {
  const clean = input.trim().toLowerCase();
  if (/^[1-5]$/.test(clean)) return Number(clean) as ClearanceLevel;
  const match = CLEARANCE_TIERS.find(
    (t) => t.name.toLowerCase() === clean || t.code.toLowerCase() === clean
  );
  return match ? match.level : null;
}

export interface MediaAttachment {
  id: string;
  type: 'video' | 'audio' | 'image';
  title: string;
  url: string;
  mimeType: string;
  durationSec?: number;
  metadata?: Record<string, string>;
}

export interface DossierIncident {
  date?: string;
  title: string;
  refId?: string;
  summary: string;
}

export interface DossierSection {
  id: string;
  title: string;
  level: number;
}

export interface DossierBacklink {
  id: string;
  title: string;
  category: string;
  clearance: ClearanceLevel;
}

export interface DossierEntry {
  id: string;
  title: string;
  source: SourceType;
  clearance: ClearanceLevel;
  category: string;
  timestamp: string;
  authorNode: string;
  summary: string;
  bodyMarkdown: string;
  tags: string[];
  media: MediaAttachment[];
  wikiFiles?: string[];
  locked?: boolean;
  classification?: string;
  aliases?: string[];
  status?: string;
  affiliations?: string[];
  knownLocations?: string[];
  timeline?: string;
  originOrganization?: string;
  relatedIds?: string[];
  redactedCount?: number;
  incidents?: DossierIncident[];
  metadata?: Record<string, string>;
  sections?: DossierSection[];
  referencedBy?: DossierBacklink[];
  restrictedBacklinkCount?: number;
  isHub?: boolean;
  parentHubId?: string;
  timelineGroup?: string;
}

export interface SystemStatus {
  totalEntries: number;
  bySource: Record<SourceType, number>;
  discordConfigured: boolean;
  lastSyncAt: string | null;
  aliases?: Record<string, string>;
  subHubIds?: string[];
}
