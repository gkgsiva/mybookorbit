CREATE TABLE "signup_invite_links" (
	"id" integer PRIMARY KEY DEFAULT 1 NOT NULL,
	"token" varchar(64) NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "signup_invite_links_single_row_chk" CHECK ("signup_invite_links"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "signup_requests" (
	"user_id" integer PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "signup_invite_links" ADD CONSTRAINT "signup_invite_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signup_requests" ADD CONSTRAINT "signup_requests_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "signup_requests_created_at_idx" ON "signup_requests" USING btree ("created_at");