"use client";

import { useRouter } from "next/navigation";
import { Check, ChevronDown, Layers, Plus } from "lucide-react";
import { DOMAIN_ORDER, WORK_DOMAINS } from "@/lib/catalogue/domains";
import type { WorkKind } from "@/lib/catalogue/kinds";
import { ADD } from "@/lib/shortcuts/shortcuts";
import { useShortcutActions } from "@/components/shortcuts/shortcuts-provider";
import { DOMAIN_ICONS, SECTION_ICONS } from "@/components/shortcuts/section-icons";
import { buttonClass } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";

export function DashboardActions({ scope }: { scope?: WorkKind }) {
  const { add } = useShortcutActions();
  const router = useRouter();
  const current = scope ? WORK_DOMAINS[scope].pluralLabel : "All media";
  const entry = (item: (typeof ADD)[number]) => {
    const Icon = SECTION_ICONS[item.section];
    return (
      <DropdownMenuItem key={item.key} icon={<Icon strokeWidth={1.5} />} onClick={() => add(item.key)}>
        {item.label}
      </DropdownMenuItem>
    );
  };
  return (
    <div className="flex items-center gap-2 [&_.dropdown-panel]:bg-bg-secondary! [&_.dropdown-icon]:self-center">
      <DropdownMenu
        label={`Filter dashboard by medium, ${current}`}
        tooltip="Filter dashboard"
        trigger={
          <button type="button" className={`${buttonClass("ghost")} w-32 justify-between border border-glass-border bg-bg-secondary`}>
            {current}
            <ChevronDown strokeWidth={1.5} aria-hidden />
          </button>
        }
      >
        {[undefined, ...DOMAIN_ORDER].map((kind) => {
          const Icon = kind ? DOMAIN_ICONS[kind] : Layers;
          return (
            <DropdownMenuItem
              key={kind ?? "all"}
              icon={<Icon strokeWidth={1.5} />}
              checked={kind === scope}
              shortcut={kind === scope && <Check className="size-4" strokeWidth={1.5} aria-hidden />}
              onClick={() => {
                if (kind !== scope) router.push(kind ? `/?kind=${kind}` : "/");
              }}
            >
              {kind ? WORK_DOMAINS[kind].pluralLabel : "All media"}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenu>
      <DropdownMenu
        label="Add"
        trigger={
          <button type="button" className={buttonClass()}>
            <Plus strokeWidth={1.5} aria-hidden />
            Add
          </button>
        }
      >
        {ADD.slice(0, DOMAIN_ORDER.length).map(entry)}
        <DropdownMenuSeparator />
        {ADD.slice(DOMAIN_ORDER.length).map(entry)}
      </DropdownMenu>
    </div>
  );
}
