import { readDrill } from "../db/system-state";

const HEADERS = {
  "Cache-Control": "no-store",
  "X-Robots-Tag": "noindex",
  "Content-Type": "text/plain",
};

/**
 * The failure drill's target: answers `ok` with 200, or 503 while the drill is set to fail. It's
 * outside Access so infrared's checks can reach it, reveals nothing but that one state, and only
 * exists while a drill runs (404 otherwise).
 */
export async function handleDrill(request: Request, db: D1Database): Promise<Response> {
  const drill = await readDrill(db);
  if (!drill.active) return new Response(null, { status: 404, headers: HEADERS });
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405, headers: { ...HEADERS, Allow: "GET, HEAD" } });
  }
  const body = request.method === "HEAD" ? null : drill.failing ? "failing (drill)" : "ok";
  return new Response(body, { status: drill.failing ? 503 : 200, headers: HEADERS });
}
