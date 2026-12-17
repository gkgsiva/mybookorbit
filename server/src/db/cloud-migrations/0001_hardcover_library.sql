CREATE TABLE "hcl_libraries" (
	"library_id" integer PRIMARY KEY NOT NULL,
	"user_id" integer NOT NULL,
	"api_token" varchar(2048) NOT NULL,
	"hardcover_username" varchar(255),
	"bucket_prefix" varchar(1024) DEFAULT '' NOT NULL,
	"include" jsonb NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hcl_books" (
	"id" serial PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"hardcover_book_id" integer NOT NULL,
	"book_id" integer NOT NULL,
	"title" text NOT NULL,
	"authors" jsonb NOT NULL,
	"series_name" text,
	"series_position" varchar(20),
	"details_applied" boolean DEFAULT false NOT NULL,
	"matched_object_key" varchar(1024),
	"matched_at" timestamp with time zone,
	"match_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hcl_shelf_books" (
	"shelf_id" integer NOT NULL,
	"hardcover_book_id" integer NOT NULL,
	"position" real NOT NULL,
	CONSTRAINT "hcl_shelf_books_shelf_id_hardcover_book_id_pk" PRIMARY KEY("shelf_id","hardcover_book_id")
);
--> statement-breakpoint
CREATE TABLE "hcl_shelves" (
	"id" serial PRIMARY KEY NOT NULL,
	"library_id" integer NOT NULL,
	"kind" varchar(10) NOT NULL,
	"hardcover_id" integer NOT NULL,
	"name" text NOT NULL,
	"position" integer DEFAULT 0 NOT NULL,
	"collection_id" integer,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hcl_libraries" ADD CONSTRAINT "hcl_libraries_library_id_libraries_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."libraries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hcl_libraries" ADD CONSTRAINT "hcl_libraries_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hcl_books" ADD CONSTRAINT "hcl_books_library_id_hcl_libraries_library_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."hcl_libraries"("library_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hcl_books" ADD CONSTRAINT "hcl_books_book_id_books_id_fk" FOREIGN KEY ("book_id") REFERENCES "public"."books"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hcl_shelf_books" ADD CONSTRAINT "hcl_shelf_books_shelf_id_hcl_shelves_id_fk" FOREIGN KEY ("shelf_id") REFERENCES "public"."hcl_shelves"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hcl_shelves" ADD CONSTRAINT "hcl_shelves_library_id_hcl_libraries_library_id_fk" FOREIGN KEY ("library_id") REFERENCES "public"."hcl_libraries"("library_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hcl_shelves" ADD CONSTRAINT "hcl_shelves_collection_id_collections_id_fk" FOREIGN KEY ("collection_id") REFERENCES "public"."collections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hcl_books_library_hc_uidx" ON "hcl_books" USING btree ("library_id","hardcover_book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hcl_books_book_uidx" ON "hcl_books" USING btree ("book_id");--> statement-breakpoint
CREATE UNIQUE INDEX "hcl_shelves_library_kind_hc_uidx" ON "hcl_shelves" USING btree ("library_id","kind","hardcover_id");