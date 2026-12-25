CREATE TABLE "billing_matrix" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"tool" varchar(64) NOT NULL,
	"tool_label" varchar(128) DEFAULT '' NOT NULL,
	"model" varchar(128) DEFAULT '' NOT NULL,
	"member_level" varchar(32) DEFAULT 'all' NOT NULL,
	"points" integer DEFAULT 0 NOT NULL,
	"cost_cents" bigint DEFAULT 0 NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"remark" text,
	"update_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "billing_matrix_unique_idx" ON "billing_matrix" USING btree ("tool","model","member_level");--> statement-breakpoint
CREATE INDEX "billing_matrix_tool_idx" ON "billing_matrix" USING btree ("tool","status");