CREATE TABLE "analytics_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"event_key" varchar(96) NOT NULL,
	"event_name" varchar(64) NOT NULL,
	"external_user_id" varchar(64) DEFAULT '' NOT NULL,
	"agent_id" varchar(64) DEFAULT '' NOT NULL,
	"session_id" varchar(64) DEFAULT '' NOT NULL,
	"project_id" bigint,
	"page" varchar(255) DEFAULT '' NOT NULL,
	"source" varchar(32) DEFAULT 'web' NOT NULL,
	"props" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"event_time" timestamp with time zone DEFAULT now() NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_clients" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(128) NOT NULL,
	"key_prefix" varchar(24) NOT NULL,
	"key_hash" varchar(128) NOT NULL,
	"scopes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rate_limit_per_min" integer DEFAULT 60 NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"remark" text DEFAULT '' NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"last_used_at" timestamp with time zone,
	"request_count" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "api_request_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"client_id" bigint NOT NULL,
	"method" varchar(8) DEFAULT 'GET' NOT NULL,
	"path" varchar(255) DEFAULT '' NOT NULL,
	"status_code" integer DEFAULT 0 NOT NULL,
	"latency_ms" integer DEFAULT 0 NOT NULL,
	"ip" varchar(64) DEFAULT '' NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_theme_versions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(128) NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" varchar(16) DEFAULT 'draft' NOT NULL,
	"rollout_percent" integer DEFAULT 100 NOT NULL,
	"target_agent_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"tokens" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"published_by" varchar(64) DEFAULT '' NOT NULL,
	"published_at" timestamp with time zone,
	"superseded_at" timestamp with time zone,
	"rolled_back_at" timestamp with time zone,
	"rolled_back_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tenant_domains" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"host" varchar(255) NOT NULL,
	"agent_id" varchar(64) DEFAULT '0' NOT NULL,
	"brand_name" varchar(128) DEFAULT '' NOT NULL,
	"browser_title" varchar(255) DEFAULT '' NOT NULL,
	"logo_url" text,
	"status" integer DEFAULT 1 NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	"remark" text DEFAULT '' NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"endpoint_id" bigint NOT NULL,
	"event" varchar(64) NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"response_status" integer DEFAULT 0 NOT NULL,
	"message" text DEFAULT '' NOT NULL,
	"duration_ms" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(128) NOT NULL,
	"url" text NOT NULL,
	"secret" varchar(128) DEFAULT '' NOT NULL,
	"events" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"failure_count" integer DEFAULT 0 NOT NULL,
	"last_status" varchar(16) DEFAULT 'idle' NOT NULL,
	"last_message" text DEFAULT '' NOT NULL,
	"last_triggered_at" timestamp with time zone,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "analytics_events_key_idx" ON "analytics_events" USING btree ("event_key");--> statement-breakpoint
CREATE INDEX "analytics_events_name_time_idx" ON "analytics_events" USING btree ("event_name","event_time");--> statement-breakpoint
CREATE INDEX "analytics_events_user_time_idx" ON "analytics_events" USING btree ("external_user_id","event_time");--> statement-breakpoint
CREATE INDEX "analytics_events_agent_time_idx" ON "analytics_events" USING btree ("agent_id","event_time");--> statement-breakpoint
CREATE UNIQUE INDEX "api_clients_prefix_idx" ON "api_clients" USING btree ("key_prefix");--> statement-breakpoint
CREATE INDEX "api_clients_status_idx" ON "api_clients" USING btree ("status");--> statement-breakpoint
CREATE INDEX "api_request_logs_client_time_idx" ON "api_request_logs" USING btree ("client_id","create_time");--> statement-breakpoint
CREATE INDEX "site_theme_versions_status_idx" ON "site_theme_versions" USING btree ("status","update_time");--> statement-breakpoint
CREATE UNIQUE INDEX "tenant_domains_host_idx" ON "tenant_domains" USING btree ("host");--> statement-breakpoint
CREATE INDEX "tenant_domains_agent_idx" ON "tenant_domains" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_endpoint_time_idx" ON "webhook_deliveries" USING btree ("endpoint_id","create_time");--> statement-breakpoint
CREATE INDEX "webhook_endpoints_status_idx" ON "webhook_endpoints" USING btree ("status","update_time");