// Minimal robots.txt parser (RFC 9309 subset): user-agent groups, Allow/Disallow with longest-match precedence, * and $ wildcards.

interface Rule { allow: boolean; pattern: string }
export interface RobotsRules { rules: Rule[]; crawlDelay: number | null }

export function parseRobots(txt: string, agent: string): RobotsRules {
  const token = agent.split(/[\/\s]/)[0].toLowerCase();
  const groups: { agents: string[]; rules: Rule[]; delay: number | null }[] = [];
  let cur: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of txt.split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const field = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (field === 'user-agent') {
      if (!cur || !lastWasAgent) { cur = { agents: [], rules: [], delay: null }; groups.push(cur); }
      cur.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!cur) continue;
    if (field === 'allow') cur.rules.push({ allow: true, pattern: value });
    else if (field === 'disallow') cur.rules.push({ allow: false, pattern: value });
    else if (field === 'crawl-delay') cur.delay = Number(value) || null;
  }
  const specific = groups.filter((g) => g.agents.some((a) => a !== '*' && token.includes(a)));
  const chosen = specific.length ? specific : groups.filter((g) => g.agents.includes('*'));
  return { rules: chosen.flatMap((g) => g.rules), crawlDelay: chosen.find((g) => g.delay)?.delay ?? null };
}

function matches(pattern: string, path: string): boolean {
  if (!pattern) return false; // empty Disallow = allow all
  const re = new RegExp('^' + pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$').replace(/\$$/, '$'));
  return re.test(path);
}

export function robotsAllows(r: RobotsRules, path: string): boolean {
  let best: { len: number; allow: boolean } | null = null;
  for (const rule of r.rules) {
    if (!rule.pattern || !matches(rule.pattern, path)) continue;
    const len = rule.pattern.length;
    if (!best || len > best.len || (len === best.len && rule.allow)) best = { len, allow: rule.allow };
  }
  return best ? best.allow : true;
}
