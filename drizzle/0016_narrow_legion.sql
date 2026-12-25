ALTER TABLE "image_projects" ADD COLUMN "is_public" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "image_projects" ADD COLUMN "is_official" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "image_projects_official_idx" ON "image_projects" USING btree ("is_official","update_time");