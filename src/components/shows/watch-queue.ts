import { readerUuid } from "@/lib/reader/uuid";
import { toast } from "@/lib/notifications/toast";
import type { Personal, Show } from "@/lib/shows/types";
import {
  changeWatch,
  measure,
  type WatchAction,
  type WatchReceipt,
} from "@/lib/shows/watch";
import { notifyWatch, writeWatch } from "./save";
import type { LibrarySnapshot } from "./library-load";

type Progress = Pick<Show, "log" | "cycleEventIds" | "archived"> &
  ReturnType<typeof measure>;
export type WatchQueue = Map<
  number,
  {
    workId: string;
    preview: Progress;
    saved: Promise<Show>;
  }
>;

// Keep pending edits separate from the last confirmed library. A navigation
// can replace summaries with full records while a save is still in flight.
export function withPending(data: LibrarySnapshot, queue: WatchQueue) {
  if (!queue.size) return data;
  return {
    ...data,
    shows: data.shows.map((show) => {
      const entry = queue.get(show.id);
      return entry?.workId === show.workId
        ? { ...show, ...entry.preview }
        : show;
    }),
  };
}

export function applyReceipt(show: Show, ack: WatchReceipt): Show {
  return {
    ...show,
    revision: ack.revision,
    updatedAt: ack.updatedAt,
    archived: ack.archived,
    log: ack.log,
    cycleEventIds: ack.cycleEventIds,
    next: ack.next,
    upcoming: ack.upcoming,
    statusLabel: ack.statusLabel,
    count: ack.count,
    aired: ack.aired,
  };
}

interface Observer {
  publish: (failed?: boolean) => void;
  commit: (ack: WatchReceipt, before: Show) => Show;
  undo: (
    action: Extract<WatchAction, { type: "undo" }>,
    quickUndo?: Personal["quickUndo"],
  ) => void;
}

// Each series has its own chain. A second tap can undo even an unconfirmed
// viewing because both sides derive event IDs from the same request ID.
export function enqueueWatch(
  queue: WatchQueue,
  show: Show,
  today: string,
  action: WatchAction,
  observer: Observer,
  quickUndo?: Personal["quickUndo"],
) {
  const id = show.id;
  const previous = queue.get(id);
  if (previous && previous.workId !== show.workId)
    throw Error("This show changed elsewhere. Reload before editing.");
  const requestId = readerUuid();
  const prior = previous?.preview ?? show;
  const viewing = changeWatch(
    show,
    {
      log: prior.log,
      cycleEventIds: prior.cycleEventIds,
      rewatching: show.rewatching,
      quickUndo,
    },
    action,
    requestId,
    today,
  );
  const preview = {
    log: viewing.log,
    cycleEventIds: viewing.cycleEventIds,
    archived: quickUndo?.archived ?? false,
    ...measure(show, viewing, today),
  };

  async function submit(before: Show) {
    let saved: Show;
    try {
      const ack = await writeWatch(action, before.revision, requestId);
      if (
        ack.id !== id ||
        ack.workId !== before.workId ||
        ack.revision < before.revision ||
        ack.revision > before.revision + 1
      )
        throw Error("This show changed elsewhere. Reload before editing.");
      saved = observer.commit(ack, before);
    } catch (error) {
      // All later taps on this series depend on this write. Reject the
      // chain without sending them against an unknown revision.
      queue.delete(id);
      observer.publish(true);
      toast.error(
        error instanceof Error ? error.message : "Couldn’t save this viewing.",
      );
      throw error;
    }
    if (queue.get(id)?.preview === preview) {
      queue.delete(id);
      if (action.type === "undo")
        toast.success(
          action.quick ? "Watch history restored" : "Viewing removed",
          { id: "shows-watch-" + id },
        );
      else
        notifyWatch(
          saved,
          requestId,
          before.revision,
          action.type === "watchAll",
          (undo) => {
            observer.undo(
              undo,
              action.type === "watchAll"
                ? {
                    requestId,
                    archived: before.archived,
                    shelf: before.log.shelf,
                    previousCount: before.log.events.length,
                  }
                : undefined,
            );
          },
        );
    }
    observer.publish();
    return saved;
  }
  const saved = (previous?.saved ?? Promise.resolve(show)).then(submit);
  queue.set(id, { workId: show.workId, preview, saved });
  observer.publish();
  return saved;
}
