import type { Connector } from './types';
import { ashby, greenhouse, lever, smartrecruiters, workable } from './ats';
import { careersPage } from './careers';
import { fundingRss, newsRss, websiteFeed } from './feeds';
import { linkedinManual, linkedinSearch } from './linkedin';
import { ycDirectory } from './discovery';
import { restrictedConnectors } from './restricted';

export const ALL_CONNECTORS: Connector[] = [
  greenhouse, lever, ashby, workable, smartrecruiters, careersPage,
  newsRss, fundingRss, websiteFeed,
  linkedinManual, linkedinSearch,
  ycDirectory,
  ...restrictedConnectors,
];

const byKey = new Map(ALL_CONNECTORS.map((c) => [c.key, c]));
export const getConnector = (key: string) => byKey.get(key) ?? null;
export const JOB_CONNECTORS = ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'careers_page'];
export const ACTIVITY_CONNECTORS = ['website_feed', 'linkedin_search'];
export const NEWS_CONNECTORS = ['news_rss', 'funding_rss'];
export const DISCOVERY_CONNECTORS = ['yc_directory'];

/** Where a connector's targets come from. Targeted connectors default to explicit company_sources rows. */
export const targetSourceOf = (c: Connector): 'company_sources' | 'tracked_companies' | 'none' => c.targetSource ?? (c.needsTargets ? 'company_sources' : 'none');
