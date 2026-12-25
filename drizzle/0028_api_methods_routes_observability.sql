CREATE TABLE "api_method_configs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"method_id" bigint NOT NULL,
	"config_id" bigint NOT NULL,
	"priority" integer DEFAULT 0 NOT NULL,
	"weight" integer DEFAULT 100 NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_rate_limit_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"bucket_key" varchar(160) NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "api_request_logs" ADD COLUMN "method_key" varchar(64) DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "api_request_logs" ADD COLUMN "api_config_id" bigint;--> statement-breakpoint
ALTER TABLE "api_method_configs" ADD CONSTRAINT "api_method_configs_method_id_api_methods_id_fk" FOREIGN KEY ("method_id") REFERENCES "public"."api_methods"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_method_configs" ADD CONSTRAINT "api_method_configs_config_id_api_configs_id_fk" FOREIGN KEY ("config_id") REFERENCES "public"."api_configs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "api_method_configs_method_config_uidx" ON "api_method_configs" USING btree ("method_id","config_id");--> statement-breakpoint
CREATE INDEX "api_method_configs_method_priority_idx" ON "api_method_configs" USING btree ("method_id","priority");--> statement-breakpoint
CREATE INDEX "api_method_configs_config_idx" ON "api_method_configs" USING btree ("config_id");--> statement-breakpoint
CREATE INDEX "api_rate_limit_events_bucket_time_idx" ON "api_rate_limit_events" USING btree ("bucket_key","create_time");--> statement-breakpoint
CREATE INDEX "api_request_logs_method_time_idx" ON "api_request_logs" USING btree ("method_key","create_time");--> statement-breakpoint
CREATE INDEX "api_request_logs_config_time_idx" ON "api_request_logs" USING btree ("api_config_id","create_time");--> statement-breakpoint
INSERT INTO "api_method_configs" ("method_id", "config_id", "priority", "weight", "status")
SELECT "id", "api_config_id", 0, 100, 1 FROM "api_methods" WHERE "api_config_id" IS NOT NULL
ON CONFLICT ("method_id", "config_id") DO NOTHING;