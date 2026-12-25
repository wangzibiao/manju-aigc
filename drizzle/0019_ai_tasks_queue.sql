ALTER TABLE "generation_records" RENAME TO "ai_tasks";--> statement-breakpoint
ALTER TABLE "ai_tasks" RENAME COLUMN "cost" TO "points_charged";--> statement-breakpoint
ALTER INDEX "generation_records_user_time_idx" RENAME TO "ai_tasks_user_time_idx";--> statement-breakpoint
ALTER INDEX "generation_records_state_idx" RENAME TO "ai_tasks_state_idx";--> statement-breakpoint
ALTER TABLE "ai_tasks" ALTER COLUMN "state" SET DEFAULT 'queued';--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "source" varchar(16) DEFAULT 'tool' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "source_id" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "node_id" bigint;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "run_id" bigint;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "api_config_id" bigint;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "protocol" varchar(32) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "model" varchar(128) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "request_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "error_kind" varchar(16) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "error" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "poll_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "next_poll_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "deadline_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "lease_owner" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "lease_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "points_cost" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "points_refunded" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "upstream_cost" numeric(14, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "units" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "unit_label" varchar(16) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "idempotency_key" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "submitted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD COLUMN "finished_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ai_tasks" ADD CONSTRAINT "ai_tasks_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
UPDATE "ai_tasks" SET
	"source" = CASE WHEN "options"->>'project_id' ~ '^[0-9]+$' THEN 'canvas' ELSE 'tool' END,
	"source_id" = CASE WHEN "options"->>'project_id' ~ '^[0-9]+$' THEN "options"->>'project_id' ELSE '' END,
	"node_id" = CASE WHEN "options"->>'node_id' ~ '^[0-9]+$' THEN ("options"->>'node_id')::bigint ELSE NULL END,
	"api_config_id" = CASE WHEN "options"->>'api_config_id' ~ '^[0-9]+$' THEN ("options"->>'api_config_id')::bigint ELSE NULL END;--> statement-breakpoint
UPDATE "ai_tasks" SET "points_cost" = "points_charged" WHERE "provider" <> 'local';--> statement-breakpoint
CREATE INDEX "ai_tasks_due_idx" ON "ai_tasks" USING btree ("state","next_poll_at") WHERE "ai_tasks"."state" in ('queued', 'running');--> statement-breakpoint
CREATE INDEX "ai_tasks_source_idx" ON "ai_tasks" USING btree ("source","source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "ai_tasks_idem_uidx" ON "ai_tasks" USING btree ("user_id","idempotency_key") WHERE "ai_tasks"."idempotency_key" <> '';--> statement-breakpoint
CREATE UNIQUE INDEX "ai_tasks_provider_task_uidx" ON "ai_tasks" USING btree ("api_config_id","provider_task_id") WHERE "ai_tasks"."provider_task_id" <> '';
