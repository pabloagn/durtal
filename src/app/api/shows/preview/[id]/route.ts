import {
  fetchShow,
  fetchShowSummary,
  providerResponse,
  tmdbId,
} from "@/lib/shows/provider";
import { withPeople } from "@/lib/shows/people";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = tmdbId((await params).id);
  if (!id) return Response.json({ error: "Invalid show." }, { status: 400 });
  return providerResponse(async () => {
    const show =
      new URL(request.url).searchParams.get("summary") === "1"
        ? await fetchShowSummary(id)
        : await fetchShow(id);
    return {
      ...show,
      extra: undefined,
      credits: await withPeople(show.credits),
    };
  });
}
