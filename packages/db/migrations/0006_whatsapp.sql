CREATE TABLE "whatsapp_inbound" (
	"message_id" text PRIMARY KEY NOT NULL,
	"phone" text NOT NULL,
	"user_id" uuid,
	"command" text,
	"ok" boolean DEFAULT true NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "whatsapp_links" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"phone" text,
	"linked_at" timestamp with time zone,
	"pending_code_hash" text,
	"pending_expires_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "whatsapp_inbound" ADD CONSTRAINT "whatsapp_inbound_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "whatsapp_links" ADD CONSTRAINT "whatsapp_links_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_inbound_phone_idx" ON "whatsapp_inbound" USING btree ("phone","received_at");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_links_phone_idx" ON "whatsapp_links" USING btree ("phone");--> statement-breakpoint
CREATE UNIQUE INDEX "whatsapp_links_code_idx" ON "whatsapp_links" USING btree ("pending_code_hash");