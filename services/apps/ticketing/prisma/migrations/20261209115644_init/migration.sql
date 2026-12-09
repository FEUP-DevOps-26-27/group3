-- CreateEnum
CREATE TYPE "sales_status" AS ENUM ('NOT_OPEN', 'OPEN', 'CANCELLED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "reservation_status" AS ENUM ('HELD', 'CONFIRMED', 'EXPIRED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ticket_status" AS ENUM ('VALID', 'RETURNED', 'CANCELLED', 'EXPIRED');

-- CreateTable
CREATE TABLE "event_copy" (
    "event_id" TEXT NOT NULL,
    "promoter_id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "start_date_time" TIMESTAMPTZ(3) NOT NULL,
    "end_date_time" TIMESTAMPTZ(3) NOT NULL,
    "rescheduled_at" TIMESTAMPTZ(3),
    "place_id" TEXT NOT NULL,
    "place_name" TEXT,
    "place_address" TEXT,
    "city" TEXT,
    "max_tickets" INTEGER NOT NULL,
    "taken" INTEGER NOT NULL DEFAULT 0,
    "sales_status" "sales_status" NOT NULL DEFAULT 'NOT_OPEN',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "event_copy_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "ticket_type" (
    "ticket_type_id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "quantity" INTEGER NOT NULL,
    "sold" INTEGER NOT NULL DEFAULT 0,
    "returned" INTEGER NOT NULL DEFAULT 0,
    "held" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_type_pkey" PRIMARY KEY ("ticket_type_id")
);

-- CreateTable
CREATE TABLE "reservation" (
    "reservation_id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "holder_user_id" TEXT NOT NULL,
    "status" "reservation_status" NOT NULL DEFAULT 'HELD',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "total" DECIMAL(12,2) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "reservation_pkey" PRIMARY KEY ("reservation_id")
);

-- CreateTable
CREATE TABLE "reservation_item" (
    "reservation_id" UUID NOT NULL,
    "ticket_type_id" UUID NOT NULL,
    "quantity" INTEGER NOT NULL,
    "unit_price" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "reservation_item_pkey" PRIMARY KEY ("reservation_id","ticket_type_id")
);

-- CreateTable
CREATE TABLE "ticket" (
    "ticket_id" UUID NOT NULL,
    "reservation_id" UUID NOT NULL,
    "ticket_type_id" UUID NOT NULL,
    "event_id" TEXT NOT NULL,
    "holder_user_id" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "status" "ticket_status" NOT NULL DEFAULT 'VALID',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ticket_pkey" PRIMARY KEY ("ticket_id")
);

-- CreateIndex
CREATE INDEX "event_copy_promoter_id_idx" ON "event_copy"("promoter_id");

-- CreateIndex
CREATE UNIQUE INDEX "ticket_type_event_id_name_key" ON "ticket_type"("event_id", "name");

-- CreateIndex
CREATE INDEX "reservation_holder_user_id_idx" ON "reservation"("holder_user_id");

-- CreateIndex
CREATE INDEX "reservation_status_expires_at_idx" ON "reservation"("status", "expires_at");

-- CreateIndex
CREATE INDEX "reservation_event_id_status_idx" ON "reservation"("event_id", "status");

-- CreateIndex
CREATE INDEX "reservation_item_ticket_type_id_idx" ON "reservation_item"("ticket_type_id");

-- CreateIndex
CREATE INDEX "ticket_holder_user_id_idx" ON "ticket"("holder_user_id");

-- CreateIndex
CREATE INDEX "ticket_reservation_id_idx" ON "ticket"("reservation_id");

-- CreateIndex
CREATE INDEX "ticket_ticket_type_id_idx" ON "ticket"("ticket_type_id");

-- CreateIndex
CREATE INDEX "ticket_event_id_status_idx" ON "ticket"("event_id", "status");

-- AddForeignKey
ALTER TABLE "ticket_type" ADD CONSTRAINT "ticket_type_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event_copy"("event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation" ADD CONSTRAINT "reservation_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event_copy"("event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_item" ADD CONSTRAINT "reservation_item_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservation"("reservation_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reservation_item" ADD CONSTRAINT "reservation_item_ticket_type_id_fkey" FOREIGN KEY ("ticket_type_id") REFERENCES "ticket_type"("ticket_type_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket" ADD CONSTRAINT "ticket_reservation_id_fkey" FOREIGN KEY ("reservation_id") REFERENCES "reservation"("reservation_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket" ADD CONSTRAINT "ticket_ticket_type_id_fkey" FOREIGN KEY ("ticket_type_id") REFERENCES "ticket_type"("ticket_type_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ticket" ADD CONSTRAINT "ticket_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "event_copy"("event_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Rules Prisma cannot express in the schema.

-- Counters never go negative.
ALTER TABLE "event_copy"
    ADD CONSTRAINT "event_copy_max_tickets_check" CHECK ("max_tickets" >= 0),
    ADD CONSTRAINT "event_copy_taken_check" CHECK ("taken" >= 0);

-- No overselling (NFR-1): held plus sold and not returned never exceed the quantity.
ALTER TABLE "ticket_type"
    ADD CONSTRAINT "ticket_type_price_check" CHECK ("price" >= 0),
    ADD CONSTRAINT "ticket_type_counters_check" CHECK ("sold" >= 0 AND "returned" >= 0 AND "held" >= 0 AND "returned" <= "sold"),
    ADD CONSTRAINT "ticket_type_available_check" CHECK ("quantity" - ("sold" - "returned") - "held" >= 0);

ALTER TABLE "reservation"
    ADD CONSTRAINT "reservation_total_check" CHECK ("total" >= 0);

ALTER TABLE "reservation_item"
    ADD CONSTRAINT "reservation_item_quantity_check" CHECK ("quantity" > 0),
    ADD CONSTRAINT "reservation_item_unit_price_check" CHECK ("unit_price" >= 0);

ALTER TABLE "ticket"
    ADD CONSTRAINT "ticket_price_check" CHECK ("price" >= 0);
