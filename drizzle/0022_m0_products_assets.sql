CREATE TABLE "product_assets" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"product_id" bigint NOT NULL,
	"user_id" bigint NOT NULL,
	"role" varchar(16) DEFAULT 'main' NOT NULL,
	"url" text NOT NULL,
	"name" varchar(255) DEFAULT '' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"user_id" bigint NOT NULL,
	"title" varchar(255) NOT NULL,
	"category" varchar(64) DEFAULT '' NOT NULL,
	"brand" varchar(128) DEFAULT '' NOT NULL,
	"price_band" varchar(64) DEFAULT '' NOT NULL,
	"selling_points" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"audience" varchar(255) DEFAULT '' NOT NULL,
	"scenes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"compliance_note" text DEFAULT '' NOT NULL,
	"status" varchar(16) DEFAULT 'active' NOT NULL,
	"meta" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "product_assets" ADD CONSTRAINT "product_assets_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_assets_product_idx" ON "product_assets" USING btree ("product_id","role","sort");--> statement-breakpoint
CREATE INDEX "product_assets_user_idx" ON "product_assets" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "products_user_status_idx" ON "products" USING btree ("user_id","status","update_time");--> statement-breakpoint
CREATE INDEX "products_user_time_idx" ON "products" USING btree ("user_id","create_time");--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "public"."product_assets" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "public"."workflow_recipes" ENABLE ROW LEVEL SECURITY;
