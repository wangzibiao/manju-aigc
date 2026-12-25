CREATE TABLE "task_quality_marks" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"task_type" varchar(32) DEFAULT 'generation' NOT NULL,
	"task_id" integer NOT NULL,
	"quality" varchar(16) DEFAULT 'good' NOT NULL,
	"violated" boolean DEFAULT false NOT NULL,
	"reason" text,
	"author_id" varchar(64) DEFAULT '' NOT NULL,
	"author_name" varchar(128) DEFAULT '' NOT NULL,
	"prompt" text,
	"share_id" bigint,
	"share_token" varchar(64),
	"project_id" bigint,
	"snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"marked_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "task_quality_marks_task_idx" ON "task_quality_marks" USING btree ("task_type","task_id");--> statement-breakpoint
CREATE INDEX "task_quality_marks_quality_idx" ON "task_quality_marks" USING btree ("quality","violated");