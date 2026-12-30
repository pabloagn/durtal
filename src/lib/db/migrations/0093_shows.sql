ALTER TYPE "public"."work_kind_enum" ADD VALUE 'show';--> statement-breakpoint
CREATE TABLE "show_details" (
	"work_id" uuid PRIMARY KEY NOT NULL,
	"tmdb_id" integer NOT NULL,
	"data" jsonb NOT NULL,
	"personal" jsonb NOT NULL,
	"archived" boolean DEFAULT false NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "show_details_tmdb_id_unique" UNIQUE("tmdb_id"),
	CONSTRAINT "show_snapshot_id" CHECK ("show_details"."tmdb_id">0 AND ("show_details"."data"->>'id')::int IS NOT DISTINCT FROM "show_details"."tmdb_id"),
	CONSTRAINT "show_watch_owner" CHECK (("show_details"."personal"#>>'{log,showId}') IS NOT DISTINCT FROM "show_details"."work_id"::text)
);
--> statement-breakpoint
CREATE TABLE "show_people" (
	"tmdb_id" integer PRIMARY KEY NOT NULL,
	"person_id" uuid NOT NULL,
	"profile_path" text,
	CONSTRAINT "show_people_person_id_unique" UNIQUE("person_id")
);
--> statement-breakpoint
ALTER TABLE "works" DROP CONSTRAINT "works_kind_enabled_check";--> statement-breakpoint
ALTER TABLE "show_details" ADD CONSTRAINT "show_details_work_id_works_id_fk" FOREIGN KEY ("work_id") REFERENCES "public"."works"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "show_people" ADD CONSTRAINT "show_people_person_id_authors_id_fk" FOREIGN KEY ("person_id") REFERENCES "public"."authors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "works" ADD CONSTRAINT "works_kind_enabled_check" CHECK ("works"."kind"::text IN ('book', 'perfume', 'film', 'painting', 'show'));
--> statement-breakpoint
-- PostgreSQL cannot use a newly added enum value in the migration
-- transaction. Seed on the first show, before recording any credits.
CREATE FUNCTION ensure_show_roles() RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO credit_roles(id,kind,level,label)
  SELECT 'show.'||r.key, 'show', 'work', r.label
  FROM (VALUES ('creator','Creator'), ('cast','Cast'), ('writer','Writer'),
    ('director','Director'), ('producer','Producer'), ('crew','Crew')) AS r(key,label)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO taxonomy_applicability(family_id,kind,level)
  SELECT id,'show','work' FROM taxonomy_families
  WHERE is_system AND system_table IN ('themes','keywords','subjects')
  ON CONFLICT DO NOTHING;
END $$;
--> statement-breakpoint
CREATE FUNCTION validate_show_detail() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM works WHERE id=NEW.work_id AND kind::text='show') THEN
    RAISE EXCEPTION 'A television profile requires a show' USING ERRCODE='23514';
  END IF;
  IF TG_OP = 'UPDATE' AND (OLD.work_id <> NEW.work_id OR OLD.tmdb_id <> NEW.tmdb_id) THEN
    RAISE EXCEPTION 'A television profile cannot change identity' USING ERRCODE='23514';
  END IF;
  PERFORM ensure_show_roles();
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER show_identity BEFORE INSERT OR UPDATE OF work_id, tmdb_id ON show_details
FOR EACH ROW EXECUTE FUNCTION validate_show_detail();
