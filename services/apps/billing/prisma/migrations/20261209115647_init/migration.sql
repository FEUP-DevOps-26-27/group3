-- CreateEnum
CREATE TYPE "reservation_copy_status" AS ENUM ('HELD', 'ENDED');

-- CreateEnum
CREATE TYPE "payment_purpose" AS ENUM ('TICKETS', 'VENUE_RENTAL');

-- CreateEnum
CREATE TYPE "payment_status" AS ENUM ('AUTHORISED', 'CAPTURED', 'RELEASED', 'FAILED');

-- CreateEnum
CREATE TYPE "invoice_type" AS ENUM ('INVOICE', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "venue_charge_status" AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'EXPIRED', 'REPLACED');

-- CreateTable
CREATE TABLE "reservation_copy" (
    "reservation_id" TEXT NOT NULL,
    "holder_user_id" TEXT NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "status" "reservation_copy_status" NOT NULL DEFAULT 'HELD',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reservation_copy_pkey" PRIMARY KEY ("reservation_id")
);

-- CreateTable
CREATE TABLE "payment" (
    "payment_id" UUID NOT NULL,
    "purpose" "payment_purpose" NOT NULL,
    "reservation_id" TEXT,
    "charge_id" UUID,
    "user_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "payment_status" NOT NULL,
    "idempotency_key" TEXT NOT NULL,
    "provider_reference" TEXT,
    "billing_details" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_pkey" PRIMARY KEY ("payment_id")
);

-- CreateTable
CREATE TABLE "refund" (
    "refund_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "ticket_id" TEXT NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "provider_reference" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "refund_pkey" PRIMARY KEY ("refund_id")
);

-- CreateTable
CREATE TABLE "invoice" (
    "invoice_id" UUID NOT NULL,
    "number" TEXT NOT NULL,
    "type" "invoice_type" NOT NULL,
    "purpose" "payment_purpose" NOT NULL,
    "user_id" TEXT NOT NULL,
    "payment_id" UUID,
    "refund_id" UUID,
    "relates_to_id" UUID,
    "billing_details" JSONB NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "issued_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "invoice_pkey" PRIMARY KEY ("invoice_id")
);

-- CreateTable
CREATE TABLE "venue_charge" (
    "charge_id" UUID NOT NULL,
    "booking_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "promoter_id" TEXT NOT NULL,
    "venue_manager_id" TEXT NOT NULL,
    "last_day" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "credit" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "replaces_charge_id" UUID,
    "status" "venue_charge_status" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "venue_charge_pkey" PRIMARY KEY ("charge_id")
);

-- CreateTable
CREATE TABLE "cancelled_booking" (
    "booking_id" TEXT NOT NULL,
    "cancelled_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cancelled_booking_pkey" PRIMARY KEY ("booking_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_idempotency_key_key" ON "payment"("idempotency_key");

-- CreateIndex
CREATE INDEX "payment_user_id_idx" ON "payment"("user_id");

-- CreateIndex
CREATE INDEX "payment_reservation_id_idx" ON "payment"("reservation_id");

-- CreateIndex
CREATE INDEX "payment_charge_id_idx" ON "payment"("charge_id");

-- CreateIndex
CREATE INDEX "payment_status_idx" ON "payment"("status");

-- CreateIndex
CREATE UNIQUE INDEX "refund_ticket_id_key" ON "refund"("ticket_id");

-- CreateIndex
CREATE INDEX "refund_payment_id_idx" ON "refund"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_number_key" ON "invoice"("number");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_payment_id_key" ON "invoice"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoice_refund_id_key" ON "invoice"("refund_id");

-- CreateIndex
CREATE INDEX "invoice_user_id_purpose_type_idx" ON "invoice"("user_id", "purpose", "type");

-- CreateIndex
CREATE INDEX "invoice_relates_to_id_idx" ON "invoice"("relates_to_id");

-- CreateIndex
CREATE UNIQUE INDEX "venue_charge_booking_id_key" ON "venue_charge"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "venue_charge_replaces_charge_id_key" ON "venue_charge"("replaces_charge_id");

-- CreateIndex
CREATE INDEX "venue_charge_promoter_id_idx" ON "venue_charge"("promoter_id");

-- CreateIndex
CREATE INDEX "venue_charge_event_id_idx" ON "venue_charge"("event_id");

-- CreateIndex
CREATE INDEX "venue_charge_status_last_day_idx" ON "venue_charge"("status", "last_day");

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_charge_id_fkey" FOREIGN KEY ("charge_id") REFERENCES "venue_charge"("charge_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund" ADD CONSTRAINT "refund_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("payment_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_refund_id_fkey" FOREIGN KEY ("refund_id") REFERENCES "refund"("refund_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice" ADD CONSTRAINT "invoice_relates_to_id_fkey" FOREIGN KEY ("relates_to_id") REFERENCES "invoice"("invoice_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "venue_charge" ADD CONSTRAINT "venue_charge_replaces_charge_id_fkey" FOREIGN KEY ("replaces_charge_id") REFERENCES "venue_charge"("charge_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules Prisma cannot express in the schema.

-- A payment is for a reservation or for a venue charge, never both.
ALTER TABLE "payment"
    ADD CONSTRAINT "payment_amount_check" CHECK ("amount" >= 0),
    ADD CONSTRAINT "payment_purpose_check" CHECK (
        ("purpose" = 'TICKETS' AND "reservation_id" IS NOT NULL AND "charge_id" IS NULL)
        OR ("purpose" = 'VENUE_RENTAL' AND "charge_id" IS NOT NULL AND "reservation_id" IS NULL)
    );

-- At most one payment that has not failed per reservation (FR-12).
CREATE UNIQUE INDEX "payment_reservation_id_not_failed_key"
    ON "payment"("reservation_id") WHERE "status" <> 'FAILED';

ALTER TABLE "refund"
    ADD CONSTRAINT "refund_amount_check" CHECK ("amount" > 0);

-- An invoice belongs to a payment; a credit note to a refund and the invoice it corrects (FR-18).
ALTER TABLE "invoice"
    ADD CONSTRAINT "invoice_total_check" CHECK ("total" >= 0),
    ADD CONSTRAINT "invoice_type_check" CHECK (
        ("type" = 'INVOICE' AND "payment_id" IS NOT NULL AND "refund_id" IS NULL AND "relates_to_id" IS NULL)
        OR ("type" = 'CREDIT_NOTE' AND "refund_id" IS NOT NULL AND "relates_to_id" IS NOT NULL AND "payment_id" IS NULL)
    );

ALTER TABLE "venue_charge"
    ADD CONSTRAINT "venue_charge_amount_check" CHECK ("amount" >= 0 AND "credit" >= 0);

-- Billing records are append-only (NFR-7): invoices, credit notes and refunds
-- are never changed or deleted, and a payment's amount never changes.
CREATE FUNCTION "reject_change"() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% on "%" is not allowed: billing records are append-only', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "invoice_append_only"
    BEFORE UPDATE OR DELETE ON "invoice"
    FOR EACH ROW EXECUTE FUNCTION "reject_change"();

CREATE TRIGGER "refund_append_only"
    BEFORE UPDATE OR DELETE ON "refund"
    FOR EACH ROW EXECUTE FUNCTION "reject_change"();

CREATE TRIGGER "payment_amount_fixed"
    BEFORE UPDATE OF "amount" ON "payment"
    FOR EACH ROW WHEN (OLD."amount" IS DISTINCT FROM NEW."amount")
    EXECUTE FUNCTION "reject_change"();

CREATE TRIGGER "payment_no_delete"
    BEFORE DELETE ON "payment"
    FOR EACH ROW EXECUTE FUNCTION "reject_change"();
