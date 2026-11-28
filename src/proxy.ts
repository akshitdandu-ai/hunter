import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, verifySession, authConfig } from '@/server/auth';

// Page-level gate: unauthenticated visitors are sent to /login. API routes enforce auth themselves (see server/api/router.ts).
export async function proxy(req: NextRequest) {
  const cfg = authConfig();
  if (cfg.ok && cfg.disabled) return NextResponse.next();
  const { pathname, search } = req.nextUrl;
  if (pathname === '/login') {
    return NextResponse.next();
  }
  if (cfg.ok && (await verifySession(req.cookies.get(SESSION_COOKIE)?.value))) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = '/login';
  url.search = pathname === '/' ? '' : `?next=${encodeURIComponent(pathname + search)}`;
  return NextResponse.redirect(url);
}

export const config = { matcher: ['/((?!api/|_next/|favicon.ico|icon|robots.txt).*)'] };
