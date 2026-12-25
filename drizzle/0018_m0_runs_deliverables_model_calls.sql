CREATE TABLE "deliverables" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"run_id" bigint NOT NULL,
	"type" varchar(32) DEFAULT 'image_set' NOT NULL,
	"channel" varchar(32) DEFAULT '' NOT NULL,
	"title" varchar(255) DEFAULT '' NOT NULL,
	"spec" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"assets" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"qa_status" varchar(16) DEFAULT 'pending' NOT NULL,
	"qa_report" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"export_url" text DEFAULT '' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "model_calls" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"run_id" bigint,
	"step_key" varchar(64) DEFAULT '' NOT NULL,
	"capability" varchar(64) DEFAULT '' NOT NULL,
	"provider" varchar(64) DEFAULT '' NOT NULL,
	"model" varchar(128) DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'succeeded' NOT NULL,
	"units" integer DEFAULT 0 NOT NULL,
	"unit_label" varchar(16) DEFAULT '' NOT NULL,
	"raw_cost" numeric(14, 6) DEFAULT '0' NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"request_hash" varchar(64) DEFAULT '' NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"kind" varchar(32) DEFAULT 'tool' NOT NULL,
	"recipe_key" varchar(64) DEFAULT '' NOT NULL,
	"recipe_version" varchar(32) DEFAULT '' NOT NULL,
	"product_id" bigint,
	"project_id" bigint,
	"status" varchar(16) DEFAULT 'queued' NOT NULL,
	"estimate_points" integer DEFAULT 0 NOT NULL,
	"actual_points" integer DEFAULT 0 NOT NULL,
	"actual_cost" numeric(14, 6) DEFAULT '0' NOT NULL,
	"inputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "deliverables" ADD CONSTRAINT "deliverables_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "deliverables_run_idx" ON "deliverables" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "deliverables_user_time_idx" ON "deliverables" USING btree ("user_id","create_time");--> statement-breakpoint
CREATE INDEX "deliverables_type_qa_idx" ON "deliverables" USING btree ("type","qa_status");--> statement-breakpoint
CREATE INDEX "model_calls_run_idx" ON "model_calls" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "model_calls_user_time_idx" ON "model_calls" USING btree ("user_id","create_time");--> statement-breakpoint
CREATE INDEX "model_calls_provider_model_idx" ON "model_calls" USING btree ("provider","model","create_time");--> statement-breakpoint
CREATE INDEX "model_calls_request_hash_idx" ON "model_calls" USING btree ("request_hash");--> statement-breakpoint
CREATE INDEX "runs_user_time_idx" ON "runs" USING btree ("user_id","create_time");--> statement-breakpoint
CREATE INDEX "runs_status_idx" ON "runs" USING btree ("status","update_time");--> statement-breakpoint
CREATE INDEX "runs_project_idx" ON "runs" USING btree ("project_id");--> statement-breakpoint
CREATE INDEX "runs_recipe_idx" ON "runs" USING btree ("recipe_key","recipe_version");