CREATE TABLE "payment_configs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"channel" varchar(32) NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"app_id" varchar(64) DEFAULT '' NOT NULL,
	"private_key_cipher" text DEFAULT '' NOT NULL,
	"public_key" text DEFAULT '' NOT NULL,
	"gateway" text DEFAULT '' NOT NULL,
	"notify_url" text DEFAULT '' NOT NULL,
	"return_url" text DEFAULT '' NOT NULL,
	"products" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"updated_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "comic_categories" ADD COLUMN "base" varchar(32) DEFAULT 'comic-commerce' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "payment_configs_channel_idx" ON "payment_configs" USING btree ("channel");