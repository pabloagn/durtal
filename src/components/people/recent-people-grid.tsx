import { AuthorCard } from "@/components/authors/author-card";
import { PhonePairGrid } from "@/components/shared/phone-pair-grid";
import { getAuthors, getAuthorCoverPreviews, getPersonCardCredits } from "@/lib/actions/authors";
import type { WorkKind } from "@/lib/catalogue/kinds";
import { showPortraits } from "@/lib/shows/people";
import { mediaCrop } from "@/lib/utils/media-style";
import { countryDisplayName } from "@/lib/utils/labels";
import { mediaUrl } from "@/lib/s3/media-url";

/** Use the directory's ordering, artwork, role badges and per-medium counts. */
export async function recentPeople(scope: WorkKind | undefined, limit: number) {
  const people = await getAuthors({
    sort: "recent", limit, includeBiography: false, activePosterOnly: true,
    filters: scope ? { collections: [scope] } : undefined,
  });
  if (!people.length) return [];
  const ids = people.map((p) => p.id);
  const cards = people.map((p) => {
    const poster = p.media.find((m) => m.type === "poster" && m.isActive);
    const key = poster?.thumbnailS3Key ?? poster?.s3Key ?? p.photoS3Key;
    return {
      id: p.id, slug: p.slug ?? p.id, name: p.name,
      firstName: p.firstName, lastName: p.lastName,
      nationality: countryDisplayName(p.country),
      birthYear: p.birthYear, deathYear: p.deathYear,
      birthYearIsApproximate: p.birthYearIsApproximate,
      deathYearIsApproximate: p.deathYearIsApproximate,
      isFavourite: p.isFavourite,
      photoUrl: key ? mediaUrl(key) : null,
      posterCrop: poster ? mediaCrop(poster) : null,
      photoTone: poster?.tone ?? null,
    };
  });
  const missing = cards.filter((p) => !p.photoUrl).map((p) => p.id);
  const [portraits, covers, { roles, workCounts }] = await Promise.all([
    showPortraits(missing),
    getAuthorCoverPreviews(cards.filter((p, i) => !p.photoUrl && people[i].workAuthors.length > 0).map((p) => p.id)),
    getPersonCardCredits(ids),
  ]);
  return cards.map((p) => ({
    ...p,
    photoUrl: p.photoUrl || portraits.get(p.id) || null,
    coverPreviews: covers[p.id] ?? [],
    roles: roles[p.id] ?? [],
    workCounts: workCounts[p.id] ?? {},
    preferKind: scope,
  }));
}

export function RecentPeopleGrid({ people }: { people: Awaited<ReturnType<typeof recentPeople>> }) {
  return (
    <PhonePairGrid>
      {people.map((person) => <AuthorCard key={person.id} {...person} />)}
    </PhonePairGrid>
  );
}
