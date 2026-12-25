CREATE TABLE "admin_accounts" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"admin_id" varchar(64) NOT NULL,
	"username" varchar(128) DEFAULT '' NOT NULL,
	"role" varchar(32) DEFAULT 'agent' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL,
	"update_time" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "admin_accounts_admin_id_idx" ON "admin_accounts" USING btree ("admin_id");