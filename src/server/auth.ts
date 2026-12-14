/**
 * Google sign-in, locked to an allowlist (ALLOWED_EMAILS).
 * The session is a signed JWT in an HttpOnly cookie. The allowlist is checked on every
 * request, so removing an address from ALLOWED_EMAILS locks that account out at once.
 */
import { createHash } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";

export const SESSION_COOKIE = "kitsdaw_session";
export const SESSION_DAYS = 30;

export type User = { email: string; name: string };

export function allowedEmails(raw = process.env.ALLOWED_EMAILS ?? ""): Set<string> {
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

export const isAllowed = (email: string) => allowedEmails().has(email.trim().toLowerCase());

/** Sign-in is offered only when Google credentials and an allowlist are set. */
export const authConfigured = () =>
  !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && allowedEmails().size);

function key(): Uint8Array {
  // AUTH_SECRET if set; otherwise derived from the Google client secret, so there's one fewer secret to manage.
  const base = process.env.AUTH_SECRET || process.env.GOOGLE_CLIENT_SECRET;
  if (!base) throw new Error("Sign-in is not configured");
  return new Uint8Array(createHash("sha256").update(`kitsdaw-session:${base}`).digest());
}

export async function createSession(user: User): Promise<string> {
  return new SignJWT({ email: user.email, name: user.name })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_DAYS}d`)
    .sign(key());
}

export async function readSession(token: string | undefined): Promise<User | null> {
  if (!token || !authConfigured()) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    const email = typeof payload.email === "string" ? payload.email : "";
    if (!email || !isAllowed(email)) return null;
    return { email, name: typeof payload.name === "string" ? payload.name : email };
  } catch {
    return null;
  }
}

function cookieFrom(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie") ?? "";
  for (const part of header.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i) === name) return decodeURIComponent(part.slice(i + 1));
  }
  return undefined;
}

export const userFrom = (req: Request) => readSession(cookieFrom(req, SESSION_COOKIE));
export { cookieFrom };

export const isHttps = (req: Request) =>
  new URL(req.url).protocol === "https:" || req.headers.get("x-forwarded-proto") === "https";

export function cookie(req: Request, name: string, value: string, maxAgeSec: number): string {
  return [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
    isHttps(req) ? "Secure" : "",
  ]
    .filter(Boolean)
    .join("; ");
}

export const unauthorized = () => Response.json({ error: "Sign in first" }, { status: 401 });

/** Ids we generate are short url-safe strings; anything else never reaches storage. */
export const validId = (id: string) => /^[A-Za-z0-9_-]{1,64}$/.test(id);
