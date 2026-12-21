ALTER TABLE "books" ALTER COLUMN "library_folder_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "books" ALTER COLUMN "folder_path" DROP NOT NULL;