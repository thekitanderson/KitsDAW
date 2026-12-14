import { SESSION_COOKIE, cookie } from "@/server/auth";

export async function POST(req: Request) {
  return new Response(null, { status: 204, headers: { "Set-Cookie": cookie(req, SESSION_COOKIE, "", 0) } });
}
