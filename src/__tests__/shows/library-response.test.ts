import { gunzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { libraryResponse } from "@/lib/shows/library-response";
import { today, tracked } from "./fixture";

const data = { today, shows: [{ ...tracked(), notes: "Private ".repeat(500) }], collections: [] };
const etag = 'W/"one"';
const request = (encoding: string, validator = "") =>
  new Request("http://localhost/api/shows/library", {
    headers: { "Accept-Encoding": encoding, "If-None-Match": validator },
  });

describe("private Shows responses", () => {
  it("compresses losslessly, never caches in a proxy and reuses only the right bytes", async () => {
    for (const encoding of ["gzip", "br, GZip;q=0.8", "*"]) {
      const res = await libraryResponse(request(encoding), data, etag);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      expect(res.headers.get("Content-Encoding")).toBe("gzip");
      expect(res.headers.get("Vary")).toBe("Accept-Encoding");
      expect(res.headers.get("ETag")).toBe(etag);
      expect(JSON.parse(gunzipSync(await res.arrayBuffer()).toString())).toEqual(data);
    }
    const changed = { ...data, today: "2026-01-03" };
    const updated = await libraryResponse(request("gzip", etag), changed, 'W/"two"');
    expect(JSON.parse(gunzipSync(await updated.arrayBuffer()).toString())).toEqual(changed);
  });
  it("supports identity, refusal and tiny responses", async () => {
    for (const encoding of ["", "br", "gzip;q=0, *", "xgzip", "gzip;q=0.00"]) {
      const res = await libraryResponse(request(encoding), data, etag);
      expect(res.headers.has("Content-Encoding")).toBe(false);
      expect(await res.json()).toEqual(data);
    }
    const res = await libraryResponse(request("gzip"), { ...data, shows: [] });
    expect(res.headers.has("Content-Encoding")).toBe(false);
  });
  it("only revalidates matching summaries, never a detail", async () => {
    const conditional = request("gzip", '"older", "one"');
    const res = await libraryResponse(conditional, data, etag);
    expect(res.status).toBe(304);
    expect(res.body).toBeNull();
    expect(res.headers.get("ETag")).toBe(etag);
    expect((await libraryResponse(conditional, data)).status).toBe(200);
  });
});
