import { notFound } from "next/navigation";
import { load } from "./load";

export default async function RecordLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ ebookId: string }>;
}) {
  // Before the loading screen starts the response, so a missing eBook answers 404
  if (!(await load((await params).ebookId, false))) notFound();
  return children;
}
