import { fetchPerson, providerResponse, tmdbId } from "@/lib/shows/provider";
import { getPersonHref } from "@/lib/shows/people";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = tmdbId((await params).id);
  if (!id) return Response.json({ error: "Invalid person." }, { status: 400 });
  return providerResponse(async () => {
    const [person, href] = await Promise.all([
      fetchPerson(id),
      getPersonHref(id),
    ]);
    return { ...person, href };
  });
}
