import { Layers } from "lucide-react";
import { EmptyState } from "@/components/ui/empty-state";
import { DomainAddLink } from "@/components/domains/domain-add-link";
import { DOMAIN_ORDER, WORK_DOMAINS } from "@/lib/catalogue/domains";
import type { WorkKind } from "@/lib/catalogue/kinds";
import { DOMAIN_ICONS } from "@/components/shortcuts/section-icons";

export function EmptyCatalogue({ scope }: { scope?: WorkKind }) {
  return (
    <EmptyState
      icon={scope ? DOMAIN_ICONS[scope] : Layers}
      heading="h2"
      title={scope ? `No ${WORK_DOMAINS[scope].pluralLabel.toLowerCase()} yet` : "Nothing catalogued yet"}
      description={scope ? undefined : "Start with something you love. Your latest additions, ratings and favourites will appear here."}
      action={
        <div className="flex flex-wrap justify-center gap-2">
          {(scope ? [scope] : DOMAIN_ORDER).map((kind) => (
            <DomainAddLink key={kind} kind={kind} size="md" />
          ))}
        </div>
      }
    />
  );
}
