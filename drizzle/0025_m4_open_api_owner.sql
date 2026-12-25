ALTER TABLE "api_clients" ADD COLUMN "user_id" bigint;--> statement-breakpoint
CREATE INDEX "api_clients_user_idx" ON "api_clients" USING btree ("user_id");