import {
  fetchShow,
  fetchShowSummary,
  providerResponse,
  tmdbId,
} from "@/lib/shows/provider";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = tmdbId((await params).id);
  if (!id) return Response.json({ error: "Invalid show." }, { status: 400 });
  return providerResponse(async () => {
    if (new URL(request.url).searchParams.get("summary") === "1")
      return fetchShowSummary(id);
    const show = await fetchShow(id);
    return { ...show, extra: undefined };
  });
}
