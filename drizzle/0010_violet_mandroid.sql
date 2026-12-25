CREATE TABLE "task_retry_requests" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"task_id" integer NOT NULL,
	"kind" varchar(32) DEFAULT 'parse' NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"agent_id" varchar(64) DEFAULT '0' NOT NULL,
	"platform" varchar(32) DEFAULT '' NOT NULL,
	"task_type" varchar(32) DEFAULT '' NOT NULL,
	"source_url" text,
	"error_message" text,
	"remark" text DEFAULT '' NOT NULL,
	"requested_by" varchar(64) DEFAULT '' NOT NULL,
	"handled_by" varchar(64) DEFAULT '' NOT NULL,
	"handled_at" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "task_retry_requests_task_idx" ON "task_retry_requests" USING btree ("task_id","status");--> statement-breakpoint
CREATE INDEX "task_retry_requests_status_time_idx" ON "task_retry_requests" USING btree ("status","create_time");