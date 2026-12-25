CREATE TABLE "agent_commissions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"remote_key" varchar(96) NOT NULL,
	"agent_id" varchar(64) NOT NULL,
	"user_id" varchar(64) DEFAULT '' NOT NULL,
	"user_username" varchar(128) DEFAULT '' NOT NULL,
	"order_no" varchar(128) DEFAULT '' NOT NULL,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"commission_cents" bigint DEFAULT 0 NOT NULL,
	"rate_bp" integer DEFAULT 0 NOT NULL,
	"kind" varchar(16) DEFAULT 'direct' NOT NULL,
	"source_agent_id" varchar(64),
	"status" varchar(32) DEFAULT 'pending' NOT NULL,
	"commission_time" timestamp with time zone,
	"sync_time" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_profiles" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"agent_id" varchar(64) NOT NULL,
	"username" varchar(128) DEFAULT '' NOT NULL,
	"name" varchar(128) DEFAULT '' NOT NULL,
	"agent_code" varchar(64) DEFAULT '' NOT NULL,
	"parent_agent_id" varchar(64),
	"level" integer DEFAULT 1 NOT NULL,
	"direct_rate_bp" integer DEFAULT 0 NOT NULL,
	"sub_rate_bp" integer DEFAULT 0 NOT NULL,
	"status" integer DEFAULT 1 NOT NULL,
	"sync_time" timestamp with time zone,
	"update_by" varchar(64),
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_settlements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"agent_id" varchar(64) NOT NULL,
	"period_start" timestamp with time zone NOT NULL,
	"period_end" timestamp with time zone NOT NULL,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"commission_count" integer DEFAULT 0 NOT NULL,
	"commission_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"remark" text,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"paid_by" varchar(64),
	"paid_time" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_sites" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"agent_id" varchar(64) NOT NULL,
	"domain" varchar(255) DEFAULT '' NOT NULL,
	"brand_name" varchar(128) DEFAULT '' NOT NULL,
	"logo_text" varchar(64) DEFAULT '' NOT NULL,
	"logo_url" text,
	"browser_title" varchar(255) DEFAULT '' NOT NULL,
	"favicon_url" text,
	"brand_subtitle" varchar(255) DEFAULT '' NOT NULL,
	"footer_name" varchar(128) DEFAULT '' NOT NULL,
	"service_wechat" varchar(128) DEFAULT '' NOT NULL,
	"service_qrcode" text,
	"status" integer DEFAULT 1 NOT NULL,
	"sync_time" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_withdrawals" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"agent_id" varchar(64) NOT NULL,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"channel" varchar(32) DEFAULT '' NOT NULL,
	"account" varchar(128) DEFAULT '' NOT NULL,
	"remark" text,
	"status" varchar(16) DEFAULT 'pending' NOT NULL,
	"audit_by" varchar(64),
	"audit_remark" text,
	"paid_time" timestamp with time zone,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coupon_redemptions" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"coupon_id" bigint NOT NULL,
	"external_user_id" varchar(64) NOT NULL,
	"order_no" varchar(128) DEFAULT '' NOT NULL,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"discount_cents" bigint DEFAULT 0 NOT NULL,
	"status" varchar(16) DEFAULT 'used' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"name" varchar(128) NOT NULL,
	"type" varchar(16) DEFAULT 'discount' NOT NULL,
	"value" integer DEFAULT 0 NOT NULL,
	"threshold_cents" bigint DEFAULT 0 NOT NULL,
	"start_time" timestamp with time zone,
	"end_time" timestamp with time zone,
	"status" integer DEFAULT 1 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "order_supplements" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"order_no" varchar(128) DEFAULT '' NOT NULL,
	"user_id" varchar(64) NOT NULL,
	"agent_id" varchar(64),
	"points" integer DEFAULT 0 NOT NULL,
	"amount_cents" bigint DEFAULT 0 NOT NULL,
	"reason" text DEFAULT '' NOT NULL,
	"admin_id" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "package_extras" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"package_id" bigint NOT NULL,
	"bonus_points" integer DEFAULT 0 NOT NULL,
	"valid_days" integer DEFAULT 0 NOT NULL,
	"recommended" boolean DEFAULT false NOT NULL,
	"channel_price_cents" bigint DEFAULT 0 NOT NULL,
	"update_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "coupon_redemptions" ADD CONSTRAINT "coupon_redemptions_coupon_id_coupons_id_fk" FOREIGN KEY ("coupon_id") REFERENCES "public"."coupons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_commissions_remote_key_idx" ON "agent_commissions" USING btree ("remote_key");--> statement-breakpoint
CREATE INDEX "agent_commissions_agent_status_idx" ON "agent_commissions" USING btree ("agent_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_profiles_agent_id_idx" ON "agent_profiles" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "agent_profiles_parent_idx" ON "agent_profiles" USING btree ("parent_agent_id");--> statement-breakpoint
CREATE INDEX "agent_profiles_username_idx" ON "agent_profiles" USING btree ("username");--> statement-breakpoint
CREATE INDEX "agent_settlements_agent_status_idx" ON "agent_settlements" USING btree ("agent_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "agent_sites_agent_id_idx" ON "agent_sites" USING btree ("agent_id");--> statement-breakpoint
CREATE INDEX "agent_withdrawals_agent_idx" ON "agent_withdrawals" USING btree ("agent_id","status");--> statement-breakpoint
CREATE INDEX "coupon_redemptions_coupon_idx" ON "coupon_redemptions" USING btree ("coupon_id","status");--> statement-breakpoint
CREATE INDEX "coupon_redemptions_user_idx" ON "coupon_redemptions" USING btree ("external_user_id");--> statement-breakpoint
CREATE INDEX "coupons_status_time_idx" ON "coupons" USING btree ("status","end_time");--> statement-breakpoint
CREATE INDEX "order_supplements_user_idx" ON "order_supplements" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "order_supplements_order_idx" ON "order_supplements" USING btree ("order_no");--> statement-breakpoint
CREATE UNIQUE INDEX "package_extras_package_id_idx" ON "package_extras" USING btree ("package_id");