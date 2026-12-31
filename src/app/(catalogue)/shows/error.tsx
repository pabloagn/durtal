"use client";
import { DomainError } from "@/components/domains/domain-states";
export default function ShowsError(props: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <DomainError kind="show" {...props} />;
}
