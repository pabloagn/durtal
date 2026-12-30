import { notFound } from "next/navigation";
import type { ReactNode } from "react";

export default async function ShowLayout({
  params,
  children,
}: {
  params: Promise<{ slug: string }>;
  children: ReactNode;
}) {
  const { slug } = await params;
  if (!/^tmdb-[1-9]\d{0,9}$/.test(slug) || Number(slug.slice(5)) > 2147483647)
    notFound();
  return children;
}
