CREATE TABLE "assets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"project_id" bigint,
	"external_user_id" varchar(64) NOT NULL,
	"type" varchar(32) NOT NULL,
	"url" text,
	"local_url" text,
	"source" varchar(32) DEFAULT 'upload' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"admin_id" varchar(64) NOT NULL,
	"action" varchar(64) NOT NULL,
	"target_type" varchar(64),
	"target_id" varchar(64),
	"before" jsonb,
	"after" jsonb,
	"ip" varchar(64),
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "notifications" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"external_user_id" varchar(64) NOT NULL,
	"type" varchar(32) DEFAULT 'system' NOT NULL,
	"title" varchar(255) NOT NULL,
	"content" text,
	"link" varchar(512),
	"read_at" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "point_logs_mirror" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"external_user_id" varchar(64) NOT NULL,
	"scene" varchar(64),
	"ref_type" varchar(64),
	"ref_id" varchar(64),
	"points" integer DEFAULT 0 NOT NULL,
	"balance" integer DEFAULT 0 NOT NULL,
	"remark" text,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "projects" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"external_user_id" varchar(64) NOT NULL,
	"type" varchar(32) DEFAULT 'comic' NOT NULL,
	"title" varchar(255),
	"cover_url" text,
	"status" varchar(32) DEFAULT 'draft' NOT NULL,
	"current_step" integer DEFAULT 0 NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"agent_id" varchar(64),
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "review_records" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"target_type" varchar(32) NOT NULL,
	"target_id" bigint NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"reason" text,
	"reviewer_id" varchar(64),
	"review_time" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "work_shares" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"external_user_id" varchar(64) NOT NULL,
	"project_id" bigint,
	"asset_id" bigint,
	"token" varchar(64) NOT NULL,
	"title" varchar(255),
	"cover_url" text,
	"status" varchar(16) DEFAULT 'private' NOT NULL,
	"view_count" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "assets" ADD CONSTRAINT "assets_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_shares" ADD CONSTRAINT "work_shares_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "work_shares" ADD CONSTRAINT "work_shares_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "assets_project_idx" ON "assets" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "assets_user_type_idx" ON "assets" USING btree ("external_user_id","type");--> statement-breakpoint
CREATE INDEX "audit_logs_admin_idx" ON "audit_logs" USING btree ("admin_id","create_time");--> statement-breakpoint
CREATE INDEX "audit_logs_target_idx" ON "audit_logs" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE INDEX "notifications_user_read_idx" ON "notifications" USING btree ("external_user_id","read_at");--> statement-breakpoint
CREATE INDEX "point_logs_user_time_idx" ON "point_logs_mirror" USING btree ("external_user_id","create_time");--> statement-breakpoint
CREATE INDEX "projects_user_status_idx" ON "projects" USING btree ("external_user_id","status");--> statement-breakpoint
CREATE INDEX "projects_agent_idx" ON "projects" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "review_records_status_idx" ON "review_records" USING btree ("target_type","status");--> statement-breakpoint
CREATE INDEX "review_records_target_idx" ON "review_records" USING btree ("target_type","target_id");--> statement-breakpoint
CREATE UNIQUE INDEX "work_shares_token_idx" ON "work_shares" USING btree ("token");--> statement-breakpoint
CREATE INDEX "work_shares_user_idx" ON "work_shares" USING btree ("external_user_id","status");