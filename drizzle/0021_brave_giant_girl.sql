CREATE TABLE "workflow_recipes" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"slug" varchar(64) NOT NULL,
	"title" varchar(128) NOT NULL,
	"summary" text DEFAULT '' NOT NULL,
	"prompt" text DEFAULT '' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"keywords" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"nodes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"edges" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "workflow_recipes_slug_uidx" ON "workflow_recipes" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "workflow_recipes_enabled_sort_idx" ON "workflow_recipes" USING btree ("enabled","sort");