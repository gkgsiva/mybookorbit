CREATE TABLE "cloud_book_file_objects" (
	"book_file_id" integer PRIMARY KEY NOT NULL,
	"object_key" varchar(1024) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"source_mtime_ms" bigint NOT NULL,
	"sha256" varchar(64) NOT NULL,
	"etag" varchar(128),
	"content_type" varchar(255),
	"uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_book_file_objects_size_nonnegative_chk" CHECK ("cloud_book_file_objects"."size_bytes" >= 0)
);
--> statement-breakpoint
CREATE TABLE "cloud_inbox_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"object_key" varchar(1024) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"etag" varchar(128),
	"status" varchar(20) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"book_id" integer,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_inbox_items_status_chk" CHECK ("cloud_inbox_items"."status" in ('pending', 'processing', 'imported', 'duplicate', 'failed'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_book_file_objects_object_key_uidx" ON "cloud_book_file_objects" USING btree ("object_key");--> statement-breakpoint
CREATE INDEX "cloud_book_file_objects_sha256_idx" ON "cloud_book_file_objects" USING btree ("sha256");--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_inbox_items_object_key_etag_uidx" ON "cloud_inbox_items" USING btree ("object_key","etag");--> statement-breakpoint
CREATE INDEX "cloud_inbox_items_library_status_idx" ON "cloud_inbox_items" USING btree ("library_id","status");