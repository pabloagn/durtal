import { cache } from "react";
import { cookies } from "next/headers";
import { isUuid } from "@/lib/utils/uuid";
import { DEVICE_COOKIE, isDeviceId } from "@/lib/reader/device";
import { getEbookDecisions } from "@/lib/ebooks/review/history";
import { getEbookMarkCounts } from "@/lib/ebooks/highlights";
import { getLinkedBookForEbook } from "@/lib/ebooks/linked-book";
import { batchedReads } from "@/lib/db/read-batch";
import { getEbookDetail } from "@/lib/ebooks/library-queries";

/** Devices the Reading places section shows, and with "Show all devices" (SLN-665) */
const DEVICES_SHOWN = 5;
const DEVICES_ALL = 200;

// Request-scoped only. A layout, its metadata and its page share the same reads.
const loadExtras = cache(async (id: string) => Promise.all([
  getEbookMarkCounts(id, batchedReads),
  getEbookDecisions(id, batchedReads),
  getLinkedBookForEbook(id, batchedReads),
]));

export const load = cache(async (id: string, allDevices: boolean) => {
  if (!isUuid(id)) return null;
  const device = (await cookies()).get(DEVICE_COOKIE)?.value;
  const deviceId = isDeviceId(device) ? device : null;
  const key = id.toLowerCase();
  const [ebook, [marks, decisions, card]] = await Promise.all([
    getEbookDetail(key, batchedReads, {
      places: { deviceId, devices: allDevices ? DEVICES_ALL : DEVICES_SHOWN },
    }),
    loadExtras(key),
  ]);
  if (!ebook) return null;
  const linked = ebook.matchState === "linked" && ebook.instanceId && card?.workId === ebook.workId ? card : null;
  return { ebook, marks, decisions, linked, deviceId };
});
