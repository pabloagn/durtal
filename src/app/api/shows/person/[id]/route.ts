import { revalidatePath } from "next/cache";
import { z } from "zod";
import { crossOriginRefusal } from "@/lib/api/same-origin";
import { CACHE_TAGS, invalidate } from "@/lib/cache";
import { fetchPerson, providerResponse, tmdbId } from "@/lib/shows/provider";
import { getShowPerson, saveShowPerson } from "@/lib/shows/people";
import type { PersonData } from "@/lib/shows/types";

type Context = { params: Promise<{ id: string }> };
const save = z.strictObject({ action: z.literal("save") });
const invalid = () =>
  Response.json({ error: "Invalid person." }, { status: 400 });

export async function GET(request: Request, { params }: Context) {
  const id = tmdbId((await params).id);
  if (!id || id > 2147483647) return invalid();
  const artOnly = new URL(request.url).searchParams.get("art") === "1";
  return providerResponse(async () => {
    if (artOnly) return { durtal: await getShowPerson(id) };
    const [provider, local] = await Promise.allSettled([
      fetchPerson(id),
      getShowPerson(id),
    ]);
    if (local.status === "rejected") throw local.reason;
    const durtal = local.value;
    if (provider.status === "fulfilled")
      return { ...provider.value, durtal, href: durtal?.href };
    if (!durtal) throw provider.reason;

    // A provider outage must not lock the owner out of their own artwork.
    return {
      id,
      name: durtal.name,
      photo: durtal.photo,
      href: durtal.href,
      durtal,
      biography: "",
      birthday: null,
      credits: [],
      unavailable: true,
    } satisfies PersonData;
  });
}

export async function POST(request: Request, { params }: Context) {
  const refused = crossOriginRefusal(request);
  if (refused) return refused;
  const id = tmdbId((await params).id);
  if (!id || id > 2147483647) return invalid();
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return Response.json({ error: "Expected JSON." }, { status: 415 });
  if (!save.safeParse(await request.json().catch(() => null)).success)
    return invalid();

  // Only the verified provider identity may create a person. No client names,
  // image URLs, credits or existing catalogue IDs are accepted.
  const person = await fetchPerson(id).catch((error) =>
    providerResponse(() => Promise.reject(error)),
  );
  if (person instanceof Response) return person;
  try {
    const durtal = await saveShowPerson(person);
    invalidate(CACHE_TAGS.authors, CACHE_TAGS.activity);
    revalidatePath("/people");
    return Response.json(
      { durtal },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return Response.json(
      { error: "Could not save this person. Try again." },
      { status: 500 },
    );
  }
}
