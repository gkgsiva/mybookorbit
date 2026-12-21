CREATE TABLE "collection_hierarchy" (
	"collection_id" integer PRIMARY KEY NOT NULL,
	"library_id" integer,
	"type" varchar(10) DEFAULT 'custom' NOT NULL,
	"author_id" integer,
	"series_id" integer,
	"legacy_assignment_required" boolean DEFAULT false NOT NULL,
	"following_enabled" boolean DEFAULT false NOT NULL,
	"auto_add_enabled" boolean DEFAULT false NOT NULL,
	"last_discovery_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_hierarchy_type_chk" CHECK ("collection_hierarchy"."type" in ('custom', 'author', 'series'))
);
--> statement-breakpoint
ALTER TABLE "collection_hierarchy" ADD CONSTRAINT "collection_hierarchy_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_hierarchy" ADD CONSTRAINT "collection_hierarchy_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_hierarchy" ADD CONSTRAINT "collection_hierarchy_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_hierarchy" ADD CONSTRAINT "collection_hierarchy_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "collection_hierarchy_library_id_idx" ON "collection_hierarchy" USING btree ("library_id");--> statement-breakpoint
CREATE INDEX "collection_hierarchy_author_id_idx" ON "collection_hierarchy" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "collection_hierarchy_series_id_idx" ON "collection_hierarchy" USING btree ("series_id");
--> statement-breakpoint
WITH membership_libraries AS (
	SELECT cb.collection_id, b.library_id
	FROM "collection_books" cb
	INNER JOIN "books" b ON b.id = cb.book_id
	GROUP BY cb.collection_id, b.library_id
),
collection_assignments AS (
	SELECT c.id AS collection_id,
	       CASE WHEN count(ml.library_id) = 1 THEN min(ml.library_id) ELSE NULL END AS library_id,
	       CASE WHEN count(ml.library_id) = 1 THEN false ELSE true END AS legacy_assignment_required
	FROM "collections" c
	LEFT JOIN membership_libraries ml ON ml.collection_id = c.id
	GROUP BY c.id
)
INSERT INTO "collection_hierarchy" (
	"collection_id",
	"library_id",
	"type",
	"legacy_assignment_required",
	"following_enabled",
	"auto_add_enabled"
)
SELECT
	collection_id,
	library_id,
	'custom',
	legacy_assignment_required,
	false,
	false
FROM collection_assignments
ON CONFLICT ("collection_id") DO NOTHING;