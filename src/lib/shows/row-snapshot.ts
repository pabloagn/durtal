/** Remember one bounded set of projections per reader. The query must
 * still return every current ID and validate the version of each row.
 * Capture the map before awaiting SQL so concurrent reads cannot mix it up. */
export function rowSnapshot<T extends object>(limit: number) {
  type Entry = { version: string; value: T };
  let last: { day: string; rows: Map<string, Entry> } | undefined;
  return (day: string) => {
    const prior = last?.day === day ? last.rows : undefined;
    const rows = new Map<string, Entry>();
    return {
      versions: prior?.size
        ? JSON.stringify(Object.fromEntries(Array.from(prior, ([id, row]) => [id, row.version])))
        : undefined,
      read(id: string, version: string, fresh: T | null): T {
        const entry = fresh === null ? prior?.get(id) : { version, value: fresh };
        if (!entry || entry.version !== version) throw Error("Missing show snapshot");
        rows.set(id, entry);
        return entry.value;
      },
      finish() {
        last = rows.size <= limit ? { day, rows } : undefined;
      },
    };
  };
}
