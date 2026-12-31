import { ShowsProvider } from "@/components/shows/provider";
import styles from "./shows.module.css";

export const metadata = { title: "Shows" };

export default function ShowsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className={styles.shows}>
      <ShowsProvider>{children}</ShowsProvider>
    </div>
  );
}
