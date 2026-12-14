import { logged } from "@/server/http";
import { handleUploadPresigned, type HandleUploadPresignedBody } from "@vercel/blob/client";
import { issueSignedToken } from "@vercel/blob";
import { unauthorized, userFrom } from "@/server/auth";

export const dynamic = "force-dynamic";

const HOUR = 60 * 60 * 1000;

/**
 * Signs a one-hour upload URL so the browser can send audio straight to the private Blob store.
 * Works with the store's OIDC connection (BLOB_STORE_ID) or a read-write token.
 */
export const POST = logged("/api/blob", async (req: Request) => {
  if (!(await userFrom(req))) return unauthorized();
  const body = (await req.json()) as HandleUploadPresignedBody;
  // No completion callback is configured, so only URL requests are expected here.
  if (body.type !== "blob.generate-presigned-url") return Response.json({ error: "Unsupported" }, { status: 400 });
  if (!/^audio\/[A-Za-z0-9_-]{1,64}$/.test(body.payload.pathname)) return Response.json({ error: "Bad path" }, { status: 400 });
  const json = await handleUploadPresigned({
    body,
    request: req,
    webhookPublicKey: "unused", // only checked for completion callbacks, which this route rejects above
    getSignedToken: async (pathname) => ({
      token: await issueSignedToken({ pathname, operations: ["put"], validUntil: Date.now() + HOUR }),
      urlOptions: { addRandomSuffix: false, allowOverwrite: true, validUntil: Date.now() + HOUR },
    }),
  });
  return Response.json(json);
});
