import { logged } from "@/server/http";
import { handleUpload, type HandleUploadBody } from "@vercel/blob/client";
import { unauthorized, userFrom } from "@/server/auth";

export const dynamic = "force-dynamic";

/** Issues short-lived tokens so the browser can upload audio straight to the private Blob store. */
export const POST = logged("/api/blob", async (req: Request) => {
  if (!(await userFrom(req))) return unauthorized();
  try {
    const body = (await req.json()) as HandleUploadBody;
    const json = await handleUpload({
      body,
      request: req,
      onBeforeGenerateToken: async (pathname) => {
        if (!/^audio\/[A-Za-z0-9_-]{1,64}$/.test(pathname)) throw new Error("Bad path");
        return { addRandomSuffix: false, allowOverwrite: true };
      },
    });
    return Response.json(json);
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 400 });
  }
});
