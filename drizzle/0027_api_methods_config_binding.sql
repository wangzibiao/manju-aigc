ALTER TABLE "api_methods" ADD COLUMN "api_config_id" bigint;--> statement-breakpoint
ALTER TABLE "api_methods" ADD CONSTRAINT "api_methods_api_config_id_api_configs_id_fk" FOREIGN KEY ("api_config_id") REFERENCES "public"."api_configs"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "api_methods_config_idx" ON "api_methods" USING btree ("api_config_id");