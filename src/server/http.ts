/** Wrap a route handler: log any failure (so it shows in Vercel's runtime logs) and answer with its message. */
export function logged<A extends unknown[]>(name: string, h: (req: Request, ...rest: A) => Promise<Response>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    try {
      const res = await h(req, ...rest);
      if (res.status >= 400 && res.status !== 401 && res.status !== 404 && res.status !== 409) {
        console.error(`[api] ${req.method} ${name} -> ${res.status}: ${await res.clone().text()}`);
      }
      return res;
    } catch (e) {
      console.error(`[api] ${req.method} ${name} failed:`, e);
      return Response.json({ error: (e as Error).message || "Server error" }, { status: 500 });
    }
  };
}
