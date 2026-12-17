ALTER TABLE "hcl_libraries" ADD COLUMN "auto_sync" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "hcl_libraries" ADD COLUMN "auto_match" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "hcl_libraries" ADD COLUMN "last_auto_match_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "hcl_libraries" ADD COLUMN "last_auto_match_count" integer;--> statement-breakpoint
ALTER TABLE "hcl_books" ADD COLUMN "details_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "hcl_books" ADD COLUMN "hc_status" integer;