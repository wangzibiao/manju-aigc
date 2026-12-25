CREATE TABLE "api_configs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(64) NOT NULL,
	"provider" varchar(64) DEFAULT '' NOT NULL,
	"base_url" text DEFAULT '' NOT NULL,
	"api_key" text DEFAULT '' NOT NULL,
	"model" varchar(128) DEFAULT '' NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"remark" text DEFAULT '' NOT NULL,
	"config" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comic_cases" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" bigint NOT NULL,
	"title" varchar(128) DEFAULT '' NOT NULL,
	"type" varchar(16) DEFAULT 'image' NOT NULL,
	"media_url" text DEFAULT '' NOT NULL,
	"cover_url" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comic_categories" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(128) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"cover_url" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "comic_projects" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"category_id" bigint NOT NULL,
	"title" varchar(128) NOT NULL,
	"subtitle" varchar(255) DEFAULT '' NOT NULL,
	"cover_url" text DEFAULT '' NOT NULL,
	"base_script" text DEFAULT '' NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "image_project_edges" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" bigint NOT NULL,
	"source_node_id" bigint NOT NULL,
	"target_node_id" bigint NOT NULL,
	"label" varchar(64) DEFAULT '' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "image_project_nodes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" bigint NOT NULL,
	"type" varchar(32) DEFAULT 'text' NOT NULL,
	"title" varchar(128) DEFAULT '' NOT NULL,
	"content" text DEFAULT '' NOT NULL,
	"media_url" text DEFAULT '' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"x" integer DEFAULT 80 NOT NULL,
	"y" integer DEFAULT 140 NOT NULL,
	"width" integer DEFAULT 240 NOT NULL,
	"height" integer DEFAULT 160 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "image_projects" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"title" varchar(128) DEFAULT '未命名项目' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"cover_url" text DEFAULT '' NOT NULL,
	"viewport" jsonb DEFAULT '{"x":0,"y":0,"zoom":1}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "inspirations" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"title" varchar(128) DEFAULT '' NOT NULL,
	"type" varchar(16) DEFAULT 'image' NOT NULL,
	"input_media_url" text DEFAULT '' NOT NULL,
	"media_url" text DEFAULT '' NOT NULL,
	"cover_url" text DEFAULT '' NOT NULL,
	"preview_url" text DEFAULT '' NOT NULL,
	"prompt" text DEFAULT '' NOT NULL,
	"tags" varchar(255) DEFAULT '' NOT NULL,
	"usage_count" integer DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "api_configs_name_idx" ON "api_configs" USING btree ("name");--> statement-breakpoint
CREATE INDEX "comic_cases_project_idx" ON "comic_cases" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "comic_categories_status_sort_idx" ON "comic_categories" USING btree ("status","sort");--> statement-breakpoint
CREATE INDEX "comic_projects_category_idx" ON "comic_projects" USING btree ("category_id","status");--> statement-breakpoint
CREATE INDEX "image_project_edges_project_idx" ON "image_project_edges" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "image_project_nodes_project_idx" ON "image_project_nodes" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "image_projects_user_time_idx" ON "image_projects" USING btree ("user_id","update_time");--> statement-breakpoint
CREATE INDEX "inspirations_status_sort_idx" ON "inspirations" USING btree ("status","sort");