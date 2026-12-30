import { fetchShow, providerResponse, tmdbId } from "@/lib/shows/provider";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = tmdbId((await params).id);
  if (!id) return Response.json({ error: "Invalid show." }, { status: 400 });
  return providerResponse(async () => {
    const show = await fetchShow(id);
    return { ...show, extra: undefined };
  });
}
