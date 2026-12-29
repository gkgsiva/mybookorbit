CREATE TABLE "cloud_bucket_auto_match_libraries" (
	"library_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"checked_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cloud_bucket_auto_matches" (
	"object_key" varchar(1024) NOT NULL,
	"book_id" integer NOT NULL,
	"library_id" integer NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"added_at" timestamp with time zone,
	"error" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_bucket_auto_matches_object_key_book_id_pk" PRIMARY KEY("object_key","book_id")
);
--> statement-breakpoint
CREATE INDEX "cloud_bucket_auto_matches_library_updated_idx" ON "cloud_bucket_auto_matches" USING btree ("library_id","updated_at");