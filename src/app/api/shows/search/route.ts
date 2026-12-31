import { providerResponse, searchShows } from "@/lib/shows/provider";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const q = params.get("q")?.trim() ?? "";
  const page = Number(params.get("page") ?? 1);
  const feed = params.get("feed") ?? "trending";
  if (
    (feed !== "trending" && feed !== "top_rated" && feed !== "popular") ||
    q.length > 200 ||
    /[\u0000-\u001f]/.test(q) ||
    !Number.isInteger(page) ||
    page < 1 ||
    page > 500
  )
    return Response.json(
      {
        error:
          "Use a valid show feed, page and search of up to 200 characters.",
      },
      { status: 400 },
    );
  return providerResponse(() => searchShows(q, page, feed));
}
