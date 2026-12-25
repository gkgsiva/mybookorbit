CREATE TABLE "cloud_book_folders" (
	"book_id" integer PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"folder_name" varchar(255) NOT NULL,
	"folder_created_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cloud_library_folders" (
	"library_id" integer PRIMARY KEY NOT NULL,
	"folder_name" varchar(255) NOT NULL,
	"delete_files" boolean DEFAULT false NOT NULL,
	"folder_created_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_book_folders_library_folder_uidx" ON "cloud_book_folders" USING btree ("library_id","folder_name");--> statement-breakpoint
CREATE INDEX "cloud_book_folders_folder_created_at_idx" ON "cloud_book_folders" USING btree ("folder_created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_library_folders_folder_name_uidx" ON "cloud_library_folders" USING btree ("folder_name");