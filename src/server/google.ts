import { Google } from "arctic";

export const redirectUri = (req: Request) => `${new URL(req.url).origin}/api/auth/callback`;

export const google = (req: Request) =>
  new Google(process.env.GOOGLE_CLIENT_ID!, process.env.GOOGLE_CLIENT_SECRET!, redirectUri(req));
