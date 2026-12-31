import { ShowDetail } from "@/components/shows/detail";

export default async function ShowPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  return <ShowDetail id={Number(slug.slice(5))} />;
}
