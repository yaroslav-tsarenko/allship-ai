CREATE TABLE "email_broadcast" (
	"id" uuid PRIMARY KEY NOT NULL,
	"subject" text NOT NULL,
	"preheader" text,
	"body" text NOT NULL,
	"cta_label" text,
	"cta_url" text,
	"audience" text NOT NULL,
	"status" text DEFAULT 'sending' NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"excluded" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "email_broadcast_recipient" (
	"id" uuid PRIMARY KEY NOT NULL,
	"broadcast_id" uuid NOT NULL,
	"email" text NOT NULL,
	"user_id" text,
	"first_name" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"claimed_at" timestamp with time zone,
	"sent_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "email_broadcast" ADD CONSTRAINT "email_broadcast_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_broadcast_recipient" ADD CONSTRAINT "email_broadcast_recipient_broadcast_id_email_broadcast_id_fk" FOREIGN KEY ("broadcast_id") REFERENCES "public"."email_broadcast"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "email_broadcast_recipient" ADD CONSTRAINT "email_broadcast_recipient_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "email_broadcast_created_idx" ON "email_broadcast" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "email_broadcast_status_idx" ON "email_broadcast" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "email_broadcast_recipient_uq" ON "email_broadcast_recipient" USING btree ("broadcast_id","email");--> statement-breakpoint
CREATE INDEX "email_broadcast_recipient_queue_idx" ON "email_broadcast_recipient" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "email_broadcast_recipient_sent_idx" ON "email_broadcast_recipient" USING btree ("sent_at");--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['email_broadcast', 'email_broadcast_recipient'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', t);
    END IF;
  END LOOP;
END $$;
