CREATE TABLE "cloud_bucket_file_books" (
	"object_key" varchar(1024) NOT NULL,
	"book_id" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cloud_bucket_file_books_object_key_book_id_pk" PRIMARY KEY("object_key","book_id")
);
--> statement-breakpoint
CREATE TABLE "cloud_bucket_files" (
	"object_key" varchar(1024) PRIMARY KEY NOT NULL,
	"size_bytes" bigint NOT NULL,
	"format_rank" smallint NOT NULL,
	"work_id" varchar(32) NOT NULL,
	"title" varchar(1000) NOT NULL,
	"authors" text[] NOT NULL,
	"series_name" varchar(500),
	"series_index" varchar(20),
	"isbn" varchar(13),
	"pending" boolean NOT NULL,
	"inside_file" boolean DEFAULT false NOT NULL,
	"clear" boolean DEFAULT false NOT NULL,
	"edited" boolean DEFAULT false NOT NULL,
	"hidden" boolean DEFAULT false NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "cloud_bucket_file_books_book_id_idx" ON "cloud_bucket_file_books" USING btree ("book_id");--> statement-breakpoint
CREATE INDEX "cloud_bucket_files_work_id_idx" ON "cloud_bucket_files" USING btree ("work_id");--> statement-breakpoint
CREATE INDEX "cloud_bucket_files_pending_idx" ON "cloud_bucket_files" USING btree ("pending");