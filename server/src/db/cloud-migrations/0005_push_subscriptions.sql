CREATE TABLE "cloud_push_subscriptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"endpoint" varchar(2048) NOT NULL,
	"p256dh" varchar(128) NOT NULL,
	"auth" varchar(64) NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "cloud_mam_downloads" ADD COLUMN "asked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "cloud_push_subscriptions" ADD CONSTRAINT "cloud_push_subscriptions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_push_subscriptions_endpoint_uidx" ON "cloud_push_subscriptions" USING btree ("endpoint");--> statement-breakpoint
CREATE INDEX "cloud_push_subscriptions_user_id_idx" ON "cloud_push_subscriptions" USING btree ("user_id");