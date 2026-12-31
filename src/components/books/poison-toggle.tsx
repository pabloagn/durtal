"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Skull } from "lucide-react";
import { toast } from "@/lib/notifications/toast";
import { MARKS } from "@/lib/constants/marks";
import { MarkToggle, confirmMarkOnTouch } from "./mark-toggle";
import { setPoison } from "@/lib/actions/catalogue-client";
import { refusalMessage } from "@/lib/actions/refusal";

/** The anathema mark on the book page, beside the rare gem. */
export function PoisonToggle({
  workId,
  isPoison = false,
}: {
  workId: string;
  isPoison?: boolean;
}) {
  const router = useRouter();
  const [marked, setMarked] = useState(isPoison);
  const [pending, setPending] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    setMarked(isPoison);
  }, [isPoison]);

  function toggle() {
    if (saving.current) return;
    const next = !marked;
    saving.current = true;
    setPending(true);
    void (async () => {
      try {
        const { isPoison } = await setPoison(workId, next);
        setMarked(isPoison);
        confirmMarkOnTouch(MARKS.poison, isPoison);
        router.refresh();
      } catch (error) {
        toast.error(refusalMessage(error, `Could not update the ${MARKS.poison.label} mark. Try again.`));
      } finally {
        saving.current = false;
        setPending(false);
      }
    })();
  }

  return (
    <MarkToggle
      mark={MARKS.poison}
      icon={Skull}
      tone="text-accent-red"
      marked={marked}
      pending={pending}
      onToggle={toggle}
    />
  );
}
