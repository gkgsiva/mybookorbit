ALTER TABLE "collection_discoveries" ADD COLUMN "resolution_type" varchar(20);--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD COLUMN "resolution_library_id" integer;--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD COLUMN "resolution_conflict_book_ids" jsonb;--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD COLUMN "resolved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "collection_discoveries" ADD CONSTRAINT "collection_discoveries_resolution_library_id_libraries_id_fk" FOREIGN KEY ("resolution_library_id") REFERENCES "public"."libraries"("id") ON DELETE set null ON UPDATE no action;