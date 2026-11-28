import type { HttpClient } from './http';
import type { Logger } from '../lib/logger';
import type { SourceType } from '../domain';

export type SourceGroup = 'jobs' | 'news' | 'company_site' | 'linkedin' | 'discovery';
export type ConnectorKind = 'targeted' | 'feed' | 'manual' | 'restricted';

export interface ConnectorTarget {
  companySourceId?: string;
  companyId: string | null;
  companyName?: string;
  identifier: string;
  url?: string | null;
  config: Record<string, unknown>;
}

export interface RawItem {
  externalId: string;
  url: string;
  payload: unknown;
  target?: ConnectorTarget;
  /** Connector-defined discriminator so normalize() knows how to read the payload. */
  type?: string;
}

export interface CompanyHint { name: string; website?: string | null; location?: string | null }

export type NormalizedItem =
  | {
      kind: 'job'; externalId: string; companyId?: string | null; companyHint?: CompanyHint;
      title: string; description: string | null; locationRaw: string | null; isRemote: boolean; employmentType?: string | null;
      department?: string | null; url: string; applyUrl?: string | null; postedAt: Date | null;
    }
  | {
      kind: 'activity'; externalId: string; companyId?: string | null; companyHint?: CompanyHint; sourceType: SourceType;
      url: string; title: string | null; content: string | null; author?: string | null; publishedAt: Date | null; authorIsLeader?: boolean;
    }
  | {
      kind: 'company_lead'; name: string; website?: string | null; description?: string | null; location?: string | null;
      stageHint?: string | null; reason: string; sourceUrl: string; sectors?: string[]; foundedYear?: number | null;
    }
  | {
      /** A careers page revealed which ATS a company uses; the pipeline records it so the ATS connector can take over. */
      kind: 'source_hint'; companyId: string; sourceKey: string; identifier: string; url: string; replacesSourceId?: string;
    };

export interface FetchError { target?: string; message: string; status?: number | null; kind?: string }
export interface FetchResult { items: RawItem[]; errors: FetchError[]; targetsAttempted: number }

export interface ConnectorContext {
  http: HttpClient;
  targets: ConnectorTarget[];
  config: Record<string, unknown>;
  log: Logger;
  now: Date;
  since: Date | null;
}

export interface Restriction { status: 'restricted' | 'unavailable'; reason: string; alternative?: string }

export interface Connector {
  key: string;
  name: string;
  group: SourceGroup;
  kind: ConnectorKind;
  description: string;
  /** Env vars that must be set for the connector to work (credentials). */
  requiredEnv?: string[];
  /** Static, honest statement that this source cannot be collected compliantly. */
  restriction?: Restriction;
  /** Targeted connectors need at least one target to do anything. */
  needsTargets: boolean;
  /** Where targets come from: explicit company_sources rows, every tracked company, or none (feed/manual connectors). */
  targetSource?: 'company_sources' | 'tracked_companies' | 'none';
  defaultConfig?: Record<string, unknown>;
  defaultIntervalMinutes: number;
  /** Minimum ms between requests to one host (rate limiting). */
  minIntervalMs?: number;
  /** Extra notes shown in the Sources UI (e.g. "unverified in this environment"). */
  notes?: string;
  fetch(ctx: ConnectorContext): Promise<FetchResult>;
  normalize(raw: RawItem): NormalizedItem[];
}
