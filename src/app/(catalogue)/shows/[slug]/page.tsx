import { ShowDetail } from "@/components/shows/detail";
import { notFound } from "next/navigation";

export default async function ShowPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  if (!/^tmdb-[1-9]\d{0,9}$/.test(slug)) notFound();
  return <ShowDetail id={Number(slug.slice(5))} />;
}
