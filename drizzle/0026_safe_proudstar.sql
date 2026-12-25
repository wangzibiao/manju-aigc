CREATE TABLE "api_methods" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" varchar(64) NOT NULL,
	"name" varchar(128) NOT NULL,
	"category" varchar(32) DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"type" varchar(16) DEFAULT 'image' NOT NULL,
	"capability" varchar(32) DEFAULT '' NOT NULL,
	"provider" varchar(64) DEFAULT '' NOT NULL,
	"billing_mode" varchar(16) DEFAULT 'per_call' NOT NULL,
	"point" integer DEFAULT 0 NOT NULL,
	"unit" varchar(16) DEFAULT '次' NOT NULL,
	"qps" integer DEFAULT 0 NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"request_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"response_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"sync_source" varchar(16) DEFAULT 'catalog' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "api_methods_key_uidx" ON "api_methods" USING btree ("key");--> statement-breakpoint
CREATE INDEX "api_methods_status_sort_idx" ON "api_methods" USING btree ("status","sort");