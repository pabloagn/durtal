"use client";

import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import type { PersonPortrait } from "@/lib/shows/types";

type Change = PersonPortrait & { personId: number };
const Changes = createContext<ReadonlyMap<number, PersonPortrait>>(new Map());

/** One listener per Shows session. Every open shelf, dialog and search hit
 * should reflect a saved portrait, including a return to the default. */
export function PersonArtworkProvider({ children }: { children: ReactNode }) {
  const [changes, setChanges] = useState(
    () => new Map<number, PersonPortrait>(),
  );
  useEffect(() => {
    function changed(event: Event) {
      const { personId, ...art } = (event as CustomEvent<Change>).detail;
      setChanges((old) => new Map(old).set(personId, art));
    }
    window.addEventListener("durtal:person-art-changed", changed);
    return () =>
      window.removeEventListener("durtal:person-art-changed", changed);
  }, []);
  return <Changes.Provider value={changes}>{children}</Changes.Provider>;
}

export function usePortrait(personId?: number) {
  return useContext(Changes).get(personId ?? 0);
}
