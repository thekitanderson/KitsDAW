import { decodeIdToken } from "arctic";
import { SESSION_COOKIE, SESSION_DAYS, authConfigured, cookie, cookieFrom, createSession, isAllowed } from "@/server/auth";
import { google } from "@/server/google";

export const dynamic = "force-dynamic";

function back(req: Request, result: string, session?: string) {
  const headers = new Headers({ Location: `${new URL(req.url).origin}/?auth=${result}` });
  headers.append("Set-Cookie", cookie(req, "kitsdaw_oauth_state", "", 0));
  headers.append("Set-Cookie", cookie(req, "kitsdaw_oauth_verifier", "", 0));
  if (session) headers.append("Set-Cookie", cookie(req, SESSION_COOKIE, session, SESSION_DAYS * 86400));
  return new Response(null, { status: 302, headers });
}

export async function GET(req: Request) {
  if (!authConfigured()) return new Response("Sign-in is not configured", { status: 503 });
  const q = new URL(req.url).searchParams;
  const code = q.get("code");
  const state = q.get("state");
  const verifier = cookieFrom(req, "kitsdaw_oauth_verifier");
  if (!code || !state || !verifier || state !== cookieFrom(req, "kitsdaw_oauth_state")) return back(req, "failed");
  try {
    const tokens = await google(req).validateAuthorizationCode(code, verifier);
    // The ID token comes straight from Google's token endpoint over TLS, so its claims can be trusted as is.
    const claims = decodeIdToken(tokens.idToken()) as { email?: string; email_verified?: boolean; name?: string };
    if (!claims.email || !claims.email_verified || !isAllowed(claims.email)) return back(req, "denied");
    return back(req, "ok", await createSession({ email: claims.email, name: claims.name ?? claims.email }));
  } catch {
    return back(req, "failed");
  }
}
