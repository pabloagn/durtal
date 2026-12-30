import { ShowsProvider } from "@/components/shows/provider";
import { ShowAttribution } from "@/components/shows/attribution";

export const metadata = { title: "Shows" };

export default function ShowsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <ShowsProvider>
      {children}
      <ShowAttribution />
    </ShowsProvider>
  );
}
