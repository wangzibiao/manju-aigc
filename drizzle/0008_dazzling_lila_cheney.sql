CREATE TABLE "ops_alerts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"type" varchar(32) NOT NULL,
	"scope" varchar(128) DEFAULT '' NOT NULL,
	"severity" varchar(16) DEFAULT 'warning' NOT NULL,
	"title" varchar(255) NOT NULL,
	"detail" text DEFAULT '' NOT NULL,
	"metric" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'open' NOT NULL,
	"occurrences" integer DEFAULT 1 NOT NULL,
	"first_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"acknowledged_by" varchar(64) DEFAULT '' NOT NULL,
	"acknowledged_at" timestamp with time zone,
	"closed_by" varchar(64) DEFAULT '' NOT NULL,
	"closed_at" timestamp with time zone,
	"close_reason" text DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_backups" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(255) NOT NULL,
	"kind" varchar(32) DEFAULT 'system_config' NOT NULL,
	"status" varchar(16) DEFAULT 'ready' NOT NULL,
	"item_count" integer DEFAULT 0 NOT NULL,
	"size_bytes" integer DEFAULT 0 NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"remark" text DEFAULT '' NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"restore_count" integer DEFAULT 0 NOT NULL,
	"last_restored_at" timestamp with time zone,
	"last_restored_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_health_checks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"target" varchar(128) NOT NULL,
	"label" varchar(128) DEFAULT '' NOT NULL,
	"ok" boolean DEFAULT false NOT NULL,
	"status_code" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_schedule_runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"schedule_key" varchar(64) NOT NULL,
	"status" varchar(16) DEFAULT 'success' NOT NULL,
	"attempts" integer DEFAULT 1 NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone DEFAULT now() NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "ops_schedules" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"key" varchar(64) NOT NULL,
	"name" varchar(128) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"interval_minutes" integer DEFAULT 15 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"retry_limit" integer DEFAULT 2 NOT NULL,
	"last_run_at" timestamp with time zone,
	"next_run_at" timestamp with time zone,
	"last_status" varchar(16) DEFAULT 'idle' NOT NULL,
	"last_message" text DEFAULT '' NOT NULL,
	"run_count" integer DEFAULT 0 NOT NULL,
	"fail_count" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "ops_alerts_type_status_idx" ON "ops_alerts" USING btree ("type","status");--> statement-breakpoint
CREATE INDEX "ops_alerts_status_seen_idx" ON "ops_alerts" USING btree ("status","last_seen_at");--> statement-breakpoint
CREATE INDEX "ops_alerts_type_scope_idx" ON "ops_alerts" USING btree ("type","scope");--> statement-breakpoint
CREATE INDEX "ops_backups_kind_time_idx" ON "ops_backups" USING btree ("kind","create_time");--> statement-breakpoint
CREATE INDEX "ops_health_checks_target_time_idx" ON "ops_health_checks" USING btree ("target","create_time");--> statement-breakpoint
CREATE INDEX "ops_schedule_runs_key_time_idx" ON "ops_schedule_runs" USING btree ("schedule_key","create_time");--> statement-breakpoint
CREATE UNIQUE INDEX "ops_schedules_key_idx" ON "ops_schedules" USING btree ("key");