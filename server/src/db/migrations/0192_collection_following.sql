CREATE TABLE "collection_discoveries" (
	"id" serial PRIMARY KEY NOT NULL,
	"collection_id" integer NOT NULL,
	"author_id" integer,
	"series_id" integer,
	"provider" varchar(32) NOT NULL,
	"provider_id" varchar(512) NOT NULL,
	"identity_key" varchar(64) NOT NULL,
	"candidate" jsonb NOT NULL,
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"discovered_at" timestamp with time zone DEFAULT now() NOT NULL,
	"added_book_id" integer,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "collection_discoveries_status_chk" CHECK ("collection_discoveries"."status" in ('pending', 'added', 'dismissed', 'failed'))
);
--> statement-breakpoint
ALTER TABLE "collection_hierarchy" ADD COLUMN "next_discovery_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "collection_hierarchy" ADD COLUMN "last_discovery_status" varchar(20);--> statement-breakpoint
ALTER TABLE "collection_hierarchy" ADD COLUMN "last_discovery_error" text;--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD CONSTRAINT "collection_discoveries_collection_id_collection_hierarchy_collection_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collection_hierarchy"("collection_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD CONSTRAINT "collection_discoveries_author_id_authors_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."authors"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD CONSTRAINT "collection_discoveries_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD CONSTRAINT "collection_discoveries_added_book_id_books_id_fk" FOREIGN KEY ("added_book_id") REFERENCES "public"."books"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "collection_discoveries_collection_identity_uidx" ON "collection_discoveries" USING btree ("collection_id","identity_key");--> statement-breakpoint
CREATE UNIQUE INDEX "collection_discoveries_collection_provider_uidx" ON "collection_discoveries" USING btree ("collection_id","provider","provider_id");--> statement-breakpoint
CREATE INDEX "collection_discoveries_collection_status_idx" ON "collection_discoveries" USING btree ("collection_id","status","discovered_at");