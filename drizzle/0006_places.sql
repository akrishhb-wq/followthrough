ALTER TABLE "challenges" ADD COLUMN "places" integer;--> statement-breakpoint
ALTER TABLE "challenges" ADD CONSTRAINT "places_positive" CHECK ("challenges"."places" > 0);