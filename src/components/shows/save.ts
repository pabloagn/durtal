import { toast } from "@/lib/notifications/toast";
import { readerUuid as requestUuid } from "@/lib/reader/uuid";
import { countLabel } from "@/lib/utils/format";
import type { RequestData } from "@/lib/shows/tracking";
import type { Show, ShowAction, ShowLibrary } from "@/lib/shows/types";

export async function writeShow(
  action: RequestData["action"],
  revision: number | undefined,
  onConflict: () => void | Promise<void>,
) {
  const requestId = requestUuid();
  const response = await fetch("/api/shows/library", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, revision, requestId }),
  });
  if (!response.ok) {
    const message = (await response.json().catch(() => null))?.error;
    if (response.status === 409) await onConflict();
    throw new Error(message || "Couldn’t save. Reload and try again.");
  }
  const result: ShowLibrary = await response.json();
  return { result, requestId };
}

type Undo = Extract<ShowAction, { type: "undo" }>;
export function notifyWatch(
  show: Show,
  requestId: string,
  previousRevision: number | undefined,
  all: boolean,
  undo: (action: Undo) => void,
) {
  const added = show.log.events
    .filter((e) => e.id.startsWith(requestId + "-"))
    .map((e) => e.id);
  if (!added.length && (!all || previousRevision === show.revision)) {
    toast.info(show.title + " · Already watched");
    return;
  }
  const message =
    all && show.statusLabel === "finished"
      ? "Completed"
      : all && show.statusLabel === "caught-up"
        ? "Caught up"
        : countLabel(added.length, "episode") + " watched";
  // A newer viewing supersedes the previous Undo for this series. Keeping
  // both buttons alive can remove an earlier episode after a bulk action.
  toast.success(show.title + " · " + message, {
    id: "shows-watch-" + show.id,
    duration: 10_000 + (show.revision % 2),
    action: {
      label: "Undo",
      onClick: () =>
        undo({
          type: "undo",
          id: show.id,
          eventIds: added,
          ...(all
            ? { quick: { requestId, revision: (previousRevision ?? 0) + 1 } }
            : {}),
        }),
    },
  });
}

// The command palette also runs outside the Shows layout. Only an explicit
// press loads this code or writes to the library, never typing in search.
export async function watchFromPalette(
  target: { id: number; revision: number },
  refresh: () => void,
) {
  function changed() {
    window.dispatchEvent(new Event("durtal:shows-changed"));
    refresh();
  }
  async function save(
    action: Undo | { type: "watchAll"; id: number },
    revision: number,
  ) {
    try {
      const { result, requestId } = await writeShow(action, revision, changed);
      const show = result.shows[0];
      if (!show) throw new Error("Couldn’t load the updated show.");
      changed();
      if (action.type === "watchAll")
        notifyWatch(
          show,
          requestId,
          revision,
          true,
          (undo) => void save(undo, show.revision),
        );
      else toast.success("Watch history restored");
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Couldn’t save this show.",
      );
    }
  }
  return save({ type: "watchAll", id: target.id }, target.revision);
}
