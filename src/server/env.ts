// Central, typed access to environment variables. Never import this from client components.
export const env = {
  get databaseUrl() { return process.env.DATABASE_URL ?? ''; },
  get appPassword() { return process.env.APP_PASSWORD ?? ''; },
  get sessionSecret() { return process.env.SESSION_SECRET ?? ''; },
  get authDisabled() { return process.env.AUTH_DISABLED === 'true'; },
  get cronSecret() { return process.env.CRON_SECRET ?? ''; },
  get anthropicKey() { return process.env.ANTHROPIC_API_KEY ?? ''; },
  get geminiKey() { return process.env.GEMINI_API_KEY ?? ''; },
  get aiProvider() { return (process.env.AI_PROVIDER ?? '').toLowerCase(); }, // anthropic | gemini | heuristic | '' (auto)
  get aiModelFast() { return process.env.AI_MODEL_FAST ?? ''; },
  get aiModelQuality() { return process.env.AI_MODEL_QUALITY ?? ''; },
  get resendKey() { return process.env.RESEND_API_KEY ?? ''; },
  get emailFrom() { return process.env.EMAIL_FROM ?? 'GTM Radar <onboarding@resend.dev>'; },
  get smtpUrl() { return process.env.SMTP_URL ?? ''; },
  get braveKey() { return process.env.BRAVE_SEARCH_API_KEY ?? ''; },
  get appUrl() { return process.env.APP_URL ?? 'http://localhost:3000'; },
  get userAgent() {
    return process.env.CRAWLER_USER_AGENT ?? 'GTMRadarBot/0.1 (personal career-research tool; honours robots.txt)';
  },
  get isProd() { return process.env.NODE_ENV === 'production'; },
};

export function hasEnv(names: string[] = []): boolean {
  return names.every((n) => !!process.env[n]);
}
