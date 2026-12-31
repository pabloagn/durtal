import { gzip } from "node:zlib";
import { promisify } from "node:util";
import type { ShowLibrary } from "./types";

const compress = promisify(gzip);

// Match a coding, not a substring. An explicit refusal overrides a wildcard.
function acceptsGzip(header: string | null) {
  let wildcard = false;
  for (const entry of (header ?? "").toLowerCase().split(",")) {
    const [coding, ...params] = entry.split(";").map((s) => s.trim());
    const q = params.find((p) => /^q\s*=/.test(p));
    const quality = q ? Number(q.slice(q.indexOf("=") + 1)) : 1;
    if (coding === "gzip") return quality > 0;
    if (coding === "*") wildcard = quality > 0;
  }
  return wildcard;
}

// Compressed bytes only, for one validated version of the owner's list.
// Neither the browser nor a shared proxy should store personal history.
let last: { etag: string; bytes: Uint8Array<ArrayBuffer> } | undefined;

export async function libraryResponse(request: Request, data: ShowLibrary, etag?: string) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "Content-Type": "application/json",
    Vary: "Accept-Encoding",
  });
  if (etag) {
    headers.set("ETag", etag);
    const validators = request.headers.get("if-none-match")?.split(",") ?? [];
    if (validators.some((v) => v.trim() === "*" || v.trim().replace(/^W\//, "") === etag.slice(2)))
      return new Response(null, { status: 304, headers });
  }
  if (!acceptsGzip(request.headers.get("accept-encoding")))
    return Response.json(data, { headers });
  const cached = etag && last?.etag === etag ? last.bytes : null;
  if (!cached) {
    const json = JSON.stringify(data);
    if (json.length < 2048) return new Response(json, { headers });
    const bytes = new Uint8Array(await compress(json, { level: 3 }));
    if (etag && bytes.length <= 8 * 1024 * 1024) last = { etag, bytes };
    headers.set("Content-Encoding", "gzip");
    return new Response(bytes, { headers });
  }
  headers.set("Content-Encoding", "gzip");
  return new Response(cached, { headers });
}
