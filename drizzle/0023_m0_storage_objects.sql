CREATE TABLE "storage_objects" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" varchar(512) NOT NULL,
	"backend" varchar(16) DEFAULT 'local' NOT NULL,
	"user_id" bigint,
	"folder" varchar(128) DEFAULT '' NOT NULL,
	"file_name" varchar(255) DEFAULT '' NOT NULL,
	"content_type" varchar(128) DEFAULT '' NOT NULL,
	"size" bigint DEFAULT 0 NOT NULL,
	"url" text DEFAULT '' NOT NULL,
	"kind" varchar(16) DEFAULT 'original' NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"expires_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assets" ADD COLUMN "storage_key" varchar(512);--> statement-breakpoint
CREATE UNIQUE INDEX "storage_objects_key_uidx" ON "storage_objects" USING btree ("key");--> statement-breakpoint
CREATE INDEX "storage_objects_user_time_idx" ON "storage_objects" USING btree ("user_id","create_time");--> statement-breakpoint
CREATE INDEX "storage_objects_expiry_idx" ON "storage_objects" USING btree ("status","expires_at");
ALTER TABLE "public"."assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."storage_objects" ENABLE ROW LEVEL SECURITY;
