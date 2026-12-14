import { generateCodeVerifier, generateState } from "arctic";
import { authConfigured, cookie } from "@/server/auth";
import { google } from "@/server/google";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!authConfigured()) return new Response("Sign-in is not configured", { status: 503 });
  const state = generateState();
  const verifier = generateCodeVerifier();
  const url = google(req).createAuthorizationURL(state, verifier, ["openid", "email", "profile"]);
  url.searchParams.set("prompt", "select_account");
  const headers = new Headers({ Location: url.toString() });
  headers.append("Set-Cookie", cookie(req, "kitsdaw_oauth_state", state, 600));
  headers.append("Set-Cookie", cookie(req, "kitsdaw_oauth_verifier", verifier, 600));
  return new Response(null, { status: 302, headers });
}
