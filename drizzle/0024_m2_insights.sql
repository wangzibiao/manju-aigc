CREATE TABLE "insights" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"type" varchar(32) DEFAULT 'source_video' NOT NULL,
	"schema_version" varchar(32) DEFAULT 'viral_insight_v1' NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"confidence" numeric(4, 3) DEFAULT '0' NOT NULL,
	"evidence" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"source_url" text DEFAULT '' NOT NULL,
	"rights_note" varchar(32) DEFAULT 'reference_only' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "insights_user_time_idx" ON "insights" USING btree ("user_id","create_time");--> statement-breakpoint
CREATE INDEX "insights_user_status_idx" ON "insights" USING btree ("user_id","status","update_time");--> statement-breakpoint
CREATE INDEX "insights_type_status_idx" ON "insights" USING btree ("type","status");
ALTER TABLE "public"."insights" ENABLE ROW LEVEL SECURITY;
