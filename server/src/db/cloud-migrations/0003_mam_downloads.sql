CREATE TABLE "cloud_mam_downloads" (
	"id" uuid PRIMARY KEY NOT NULL,
	"book_id" integer NOT NULL,
	"user_id" integer NOT NULL,
	"torrent_id" integer NOT NULL,
	"title" varchar(500) NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_mam_downloads_book_id_uidx" ON "cloud_mam_downloads" USING btree ("book_id");