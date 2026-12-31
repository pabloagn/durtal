import { crossOriginRefusal } from "@/lib/api/same-origin";
import { library, librarySummary, saveShow } from "@/lib/shows/store";
import { libraryResponse } from "@/lib/shows/library-response";
import { requestSchema, ShowError } from "@/lib/shows/tracking";
import { ExternalFetchError } from "@/lib/api/external-fetch";
import { CACHE_TAGS, invalidate } from "@/lib/cache";
import { revalidatePath } from "next/cache";
export const dynamic = "force-dynamic";
const json = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const detail = Number(params.get("detail"));
  if (!Number.isSafeInteger(detail) || detail < 0 || detail > 2147483647)
    return json({ error: "Invalid show." }, 400);
  if (params.get("only") === "1")
    return detail
      ? libraryResponse(request, await library(detail, detail))
      : json({ error: "Choose a show." }, 400);
  if (detail) return libraryResponse(request, await library(detail));
  const snapshot = await librarySummary();
  return libraryResponse(request, snapshot.library, snapshot.etag);
}
export async function POST(request: Request) {
  const refused = crossOriginRefusal(request);
  if (refused) return refused;
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return json({ error: "Expected JSON." }, 415);
  const parsed = requestSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!parsed.success)
    return json({ error: "Check the values and try again." }, 400);
  try {
    const watch = await saveShow(parsed.data);
    revalidatePath("/shows", "layout");
    for (const route of ["/", "/collections", "/people"]) revalidatePath(route);
    if (parsed.data.action.type === "sync")
      return new Response(null, { status: 204 });
    if (watch && request.headers.get("X-Durtal-Watch") === "1")
      return json({ watch });
    const { action } = parsed.data;
    if (action.type === "import" || (action.type === "edit" && action.tags))
      invalidate(CACHE_TAGS.keywords);
    const id = action.id;
    return json(await library(id, id));
  } catch (error) {
    if (error instanceof ShowError) return json({ error: error.message }, 409);
    if (error instanceof ExternalFetchError)
      return json({ error: "TMDB is unavailable. Try again later." }, 502);
    // Query exceptions can include bound parameters. Never log personal data.
    return json(
      { error: "Could not save this change. Reload and try again." },
      500,
    );
  }
}
