CREATE TABLE "home_carousels" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"title" varchar(128) DEFAULT '' NOT NULL,
	"image_url" text DEFAULT '' NOT NULL,
	"link_url" text DEFAULT '' NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "miniprogram_tasks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"admin_id" varchar(64) DEFAULT '' NOT NULL,
	"wx_appid" varchar(64) DEFAULT '' NOT NULL,
	"version" varchar(32) DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"robot" integer DEFAULT 1 NOT NULL,
	"package_id" integer DEFAULT 0 NOT NULL,
	"domain" varchar(255) DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"remote_task_id" varchar(96) DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"raw_result" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "update_tasks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"version_from" varchar(32) DEFAULT '' NOT NULL,
	"version_to" varchar(32) DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"step" varchar(64) DEFAULT '' NOT NULL,
	"progress" integer DEFAULT 0 NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"error_msg" text DEFAULT '' NOT NULL,
	"logs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"create_by" varchar(64) DEFAULT '' NOT NULL,
	"started_time" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "agent_profiles" ADD COLUMN "contact_name" varchar(128) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_profiles" ADD COLUMN "mobile" varchar(32) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_profiles" ADD COLUMN "wechat" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_profiles" ADD COLUMN "commission_rate" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "home_carousels_status_sort_idx" ON "home_carousels" USING btree ("status","sort");--> statement-breakpoint
CREATE INDEX "miniprogram_tasks_status_idx" ON "miniprogram_tasks" USING btree ("status","create_time");--> statement-breakpoint
CREATE INDEX "update_tasks_status_idx" ON "update_tasks" USING btree ("status","create_time");