export type SourceType = 'MIRAHEZE' | 'DISCORD' | 'LOCAL';
export type ClearanceLevel = 1 | 2 | 3 | 4 | 5;
export type ClearanceName =
  | 'Visitor'
  | 'Member'
  | 'Outer Ouroboros'
  | 'Inner Ouroboros'
  | 'Administrator';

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
