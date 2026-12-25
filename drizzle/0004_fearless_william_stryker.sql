CREATE TABLE "notification_campaigns" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"title" varchar(255) NOT NULL,
	"content" text,
	"link" varchar(512),
	"type" varchar(32) DEFAULT 'system' NOT NULL,
	"audience" varchar(32) DEFAULT 'all' NOT NULL,
	"audience_value" varchar(255) DEFAULT '' NOT NULL,
	"recipient_count" integer DEFAULT 0 NOT NULL,
	"created_by" varchar(64) DEFAULT '' NOT NULL,
	"create_time" timestamp with time zone DEFAULT now() NOT NULL
);
