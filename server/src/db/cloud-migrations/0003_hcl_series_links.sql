CREATE TABLE "hcl_series_links" (
	"id" serial PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"series_id" integer NOT NULL,
	"hardcover_series_id" integer,
	"hardcover_series_name" text,
	"hardcover_count" integer,
	"matched_by" varchar(10),
	"mode" varchar(10) DEFAULT 'auto' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hcl_series_links" ADD CONSTRAINT "hcl_series_links_library_id_hcl_libraries_library_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."hcl_libraries"("library_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hcl_series_links" ADD CONSTRAINT "hcl_series_links_series_id_book_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."book_series"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hcl_series_links_library_series_uidx" ON "hcl_series_links" USING btree ("library_id","series_id");