CREATE TABLE "dictionaries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"namespace" varchar(64) NOT NULL,
	"key" varchar(64) NOT NULL,
	"label" varchar(128) DEFAULT '' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"active_version" integer DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "dictionary_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"dictionary_id" bigint NOT NULL,
	"version" integer NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"schema_version" varchar(32) DEFAULT '1' NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "run_steps" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" bigint NOT NULL,
	"step_key" varchar(64) NOT NULL,
	"order_index" integer DEFAULT 0 NOT NULL,
	"step_kind" varchar(16) DEFAULT 'skill' NOT NULL,
	"skill_id" bigint,
	"skill_version_id" bigint,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"max_attempts" integer DEFAULT 2 NOT NULL,
	"input_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output_history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"prompt_snapshot" text DEFAULT '' NOT NULL,
	"price_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"estimated_points" integer DEFAULT 0 NOT NULL,
	"charged_points" integer DEFAULT 0 NOT NULL,
	"refunded_points" integer DEFAULT 0 NOT NULL,
	"ai_task_id" bigint,
	"error_kind" varchar(32) DEFAULT '' NOT NULL,
	"error" text DEFAULT '' NOT NULL,
	"next_run_at" timestamp with time zone,
	"lease_owner" varchar(64) DEFAULT '' NOT NULL,
	"lease_expires_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scenario_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"scenario_id" bigint NOT NULL,
	"version" integer NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"presentation_mode" varchar(24) DEFAULT 'form' NOT NULL,
	"execution_mode" varchar(24) DEFAULT 'sequence' NOT NULL,
	"steps_config" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"ui_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"default_inputs" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output_contract" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"pricing_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"max_points" integer DEFAULT 0 NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"published_by" varchar(64) DEFAULT '' NOT NULL,
	"published_at" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scenarios" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"slug" varchar(64) NOT NULL,
	"title" varchar(128) NOT NULL,
	"subtitle" varchar(255) DEFAULT '' NOT NULL,
	"category" varchar(32) DEFAULT '' NOT NULL,
	"cover_url" text DEFAULT '' NOT NULL,
	"nav_group" varchar(32) DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"active_version" integer DEFAULT 0 NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"member_level_min" integer DEFAULT 0 NOT NULL,
	"legacy_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"update_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skill_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"skill_id" bigint NOT NULL,
	"version" integer NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"executor_type" varchar(24) DEFAULT 'atomic' NOT NULL,
	"input_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ui_schema" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"system_prompt" text DEFAULT '' NOT NULL,
	"user_prompt_template" text DEFAULT '' NOT NULL,
	"template_engine" varchar(16) DEFAULT 'mustache' NOT NULL,
	"capability_bindings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"dag_template" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"processor_key" varchar(64) DEFAULT '' NOT NULL,
	"timeout_ms" integer DEFAULT 120000 NOT NULL,
	"max_attempts" integer DEFAULT 2 NOT NULL,
	"max_units" integer DEFAULT 0 NOT NULL,
	"billing_key" varchar(64) DEFAULT '' NOT NULL,
	"pricing_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"published_by" varchar(64) DEFAULT '' NOT NULL,
	"published_at" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "skills" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"slug" varchar(64) NOT NULL,
	"name" varchar(128) NOT NULL,
	"category" varchar(32) DEFAULT 'copy' NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"icon" varchar(128) DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"active_version" integer DEFAULT 0 NOT NULL,
	"is_builtin" boolean DEFAULT false NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"update_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "model_calls" ADD COLUMN "run_step_id" bigint;--> statement-breakpoint
ALTER TABLE "point_logs" ADD COLUMN "run_id" bigint;--> statement-breakpoint
ALTER TABLE "point_logs" ADD COLUMN "run_step_id" bigint;--> statement-breakpoint
ALTER TABLE "point_logs" ADD COLUMN "entry_type" varchar(16) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "point_logs" ADD COLUMN "idempotency_key" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "scenario_id" bigint;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "scenario_version_id" bigint;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "manifest_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "pricing_snapshot" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "idempotency_key" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "canceled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dictionary_versions" ADD CONSTRAINT "dictionary_versions_dictionary_id_dictionaries_id_fk" FOREIGN KEY ("dictionary_id") REFERENCES "public"."dictionaries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_skill_version_id_skill_versions_id_fk" FOREIGN KEY ("skill_version_id") REFERENCES "public"."skill_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run_steps" ADD CONSTRAINT "run_steps_ai_task_id_ai_tasks_id_fk" FOREIGN KEY ("ai_task_id") REFERENCES "public"."ai_tasks"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "scenario_versions" ADD CONSTRAINT "scenario_versions_scenario_id_scenarios_id_fk" FOREIGN KEY ("scenario_id") REFERENCES "public"."scenarios"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "skill_versions" ADD CONSTRAINT "skill_versions_skill_id_skills_id_fk" FOREIGN KEY ("skill_id") REFERENCES "public"."skills"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_scenario_id_scenarios_id_fk" FOREIGN KEY ("scenario_id") REFERENCES "public"."scenarios"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_scenario_version_id_scenario_versions_id_fk" FOREIGN KEY ("scenario_version_id") REFERENCES "public"."scenario_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "model_calls" ADD CONSTRAINT "model_calls_run_step_id_run_steps_id_fk" FOREIGN KEY ("run_step_id") REFERENCES "public"."run_steps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_logs" ADD CONSTRAINT "point_logs_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "point_logs" ADD CONSTRAINT "point_logs_run_step_id_run_steps_id_fk" FOREIGN KEY ("run_step_id") REFERENCES "public"."run_steps"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dictionaries_namespace_key_uidx" ON "dictionaries" USING btree ("namespace","key");--> statement-breakpoint
CREATE INDEX "dictionaries_status_sort_idx" ON "dictionaries" USING btree ("status","sort");--> statement-breakpoint
CREATE UNIQUE INDEX "dictionary_versions_uidx" ON "dictionary_versions" USING btree ("dictionary_id","version");--> statement-breakpoint
CREATE INDEX "dictionary_versions_status_idx" ON "dictionary_versions" USING btree ("status","create_time");--> statement-breakpoint
CREATE UNIQUE INDEX "run_steps_run_key_uidx" ON "run_steps" USING btree ("run_id","step_key");--> statement-breakpoint
CREATE INDEX "run_steps_run_status_idx" ON "run_steps" USING btree ("run_id","status","order_index");--> statement-breakpoint
CREATE INDEX "run_steps_due_idx" ON "run_steps" USING btree ("status","next_run_at") WHERE "run_steps"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "run_steps_ai_task_idx" ON "run_steps" USING btree ("ai_task_id");--> statement-breakpoint
CREATE UNIQUE INDEX "scenario_versions_uidx" ON "scenario_versions" USING btree ("scenario_id","version");--> statement-breakpoint
CREATE INDEX "scenario_versions_status_idx" ON "scenario_versions" USING btree ("status","create_time");--> statement-breakpoint
CREATE UNIQUE INDEX "scenarios_slug_uidx" ON "scenarios" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "scenarios_status_sort_idx" ON "scenarios" USING btree ("status","sort");--> statement-breakpoint
CREATE INDEX "scenarios_category_idx" ON "scenarios" USING btree ("category");--> statement-breakpoint
CREATE UNIQUE INDEX "skill_versions_uidx" ON "skill_versions" USING btree ("skill_id","version");--> statement-breakpoint
CREATE INDEX "skill_versions_status_idx" ON "skill_versions" USING btree ("status","create_time");--> statement-breakpoint
CREATE UNIQUE INDEX "skills_slug_uidx" ON "skills" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "skills_status_category_idx" ON "skills" USING btree ("status","category");--> statement-breakpoint
CREATE INDEX "model_calls_run_step_idx" ON "model_calls" USING btree ("run_step_id");--> statement-breakpoint
CREATE INDEX "point_logs_run_step_idx" ON "point_logs" USING btree ("run_id","run_step_id");--> statement-breakpoint
CREATE UNIQUE INDEX "point_logs_idem_uidx" ON "point_logs" USING btree ("user_id","idempotency_key") WHERE "point_logs"."idempotency_key" <> '';--> statement-breakpoint
CREATE INDEX "runs_scenario_version_idx" ON "runs" USING btree ("scenario_version_id");--> statement-breakpoint
CREATE UNIQUE INDEX "runs_idem_uidx" ON "runs" USING btree ("user_id","idempotency_key") WHERE "runs"."idempotency_key" <> '';--> statement-breakpoint
ALTER TABLE "public"."dictionaries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."dictionary_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."skills" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."skill_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."scenarios" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."scenario_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."run_steps" ENABLE ROW LEVEL SECURITY;