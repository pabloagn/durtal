import { toast } from "@/lib/notifications/toast";
import { readerUuid as requestUuid } from "@/lib/reader/uuid";
import { countLabel } from "@/lib/utils/format";
import type { WatchAction, WatchReceipt } from "@/lib/shows/watch";
import type { RequestData } from "@/lib/shows/tracking";
import type { Show, ShowAction, ShowLibrary } from "@/lib/shows/types";

async function post(
  action: RequestData["action"],
  revision: number | undefined,
  requestId: string,
  onConflict?: () => void | Promise<void>,
) {
  const body = JSON.stringify({ action, revision, requestId });
  const compact = !onConflict;
  const response = await fetch("/api/shows/library", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(compact ? { "X-Durtal-Watch": "1" } : {}),
    },
    // Continue a small in-flight viewing through page navigation. Browsers
    // limit keepalive request bodies, so bulk updates use ordinary fetch.
    keepalive: compact && body.length < 16000,
    body,
  });
  if (!response.ok) {
    const message = (await response.json().catch(() => null))?.error;
    if (response.status === 409) await onConflict?.();
    throw new Error(message || "Couldn’t save. Reload and try again.");
  }
  return response.json();
}

export async function writeWatch(
  action: WatchAction,
  revision: number,
  requestId: string,
) {
  // A page can span a deployment. Older servers return the full record.
  const result: { watch: WatchReceipt } | ShowLibrary = await post(
    action,
    revision,
    requestId,
  );
  if ("watch" in result) return result.watch;
  const show = result.shows[0];
  if (!show) throw Error("Couldn’t load the updated show.");
  return { ...show, today: result.today };
}

export async function writeShow(
  action: RequestData["action"],
  revision: number | undefined,
  onConflict: () => void | Promise<void>,
) {
  const requestId = requestUuid();
  const result: ShowLibrary = await post(
    action,
    revision,
    requestId,
    onConflict,
  );
  return { result, requestId };
}

type Undo = Extract<ShowAction, { type: "undo" }>;
export function notifyWatch(
  show: Pick<Show, "log" | "title" | "revision" | "statusLabel" | "id">,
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
  if (
    !window.dispatchEvent(
      new CustomEvent("durtal:watch-show", {
        detail: target,
        cancelable: true,
      }),
    )
  )
    return;
  function changed() {
    window.dispatchEvent(new Event("durtal:shows-changed"));
    refresh();
  }
  async function save(
    action: Undo | { type: "watchAll"; id: number },
    revision: number,
  ) {
    const pending = toast.pending(
      action.type === "watchAll"
        ? "Marking show watched…"
        : "Restoring watch history…",
    );
    try {
      const requestId = requestUuid();
      const show = await writeWatch(action, revision, requestId);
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
      changed();
      toast.error(
        error instanceof Error ? error.message : "Couldn’t save this show.",
      );
    } finally {
      pending.dismiss();
    }
  }
  return save({ type: "watchAll", id: target.id }, target.revision);
}
