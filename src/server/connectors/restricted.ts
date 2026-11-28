import type { Connector } from './types';

/**
 * Sources that cannot be collected compliantly. They exist in the registry so the UI can state the limitation honestly;
 * their fetch() refuses to run and the scheduler never calls it.
 */
function restricted(key: string, name: string, group: Connector['group'], reason: string, alternative: string): Connector {
  return {
    key, name, group, kind: 'restricted', needsTargets: false, targetSource: 'none', defaultIntervalMinutes: 1440,
    description: reason, restriction: { status: 'restricted', reason, alternative },
    async fetch() { throw new Error(`${name} is restricted: ${reason}`); },
    normalize() { return []; },
  };
}

export const restrictedConnectors: Connector[] = [
  restricted('linkedin_official_api', 'LinkedIn — official API (posts, company pages, people)', 'linkedin',
    'LinkedIn\'s APIs for reading company posts, member posts and search are limited to approved partner programs; there is no self-serve API for this use case, and automated scraping or session use violates LinkedIn\'s terms.',
    'Use LinkedIn — manual capture, the public search-index connector (Brave), or a licensed data provider you hold a contract with.'),
  restricted('linkedin_jobs', 'LinkedIn Jobs', 'jobs',
    'No public API; LinkedIn prohibits automated collection of job listings. Not collected.',
    'Jobs from the same companies are collected via their Greenhouse/Lever/Ashby/Workable/SmartRecruiters boards and career pages. Capture individual LinkedIn jobs manually if needed.'),
  restricted('wellfound', 'Wellfound (AngelList Talent)', 'jobs',
    'No public API; the site blocks automated access and its terms prohibit scraping.',
    'Add the company\'s own careers page / ATS board instead (most Wellfound startups mirror roles there).'),
  restricted('naukri', 'Naukri', 'jobs',
    'No public API for job search; terms prohibit automated collection.',
    'Use company career pages / ATS boards; manual capture for individual postings.'),
  restricted('instahyre', 'Instahyre', 'jobs',
    'Candidate-facing, login-gated product with no public job feed or API.',
    'Use company career pages / ATS boards.'),
  restricted('yc_waas', 'YC Work at a Startup', 'jobs',
    'Job listings require a logged-in account and there is no public API.',
    'The YC company directory connector feeds discovery; track the companies and their ATS boards for jobs.'),
];
