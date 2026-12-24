CREATE TABLE "CommerceInvoice" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "invoiceNumber" TEXT NOT NULL,
  "amountMinor" INTEGER NOT NULL,
  "currency" VARCHAR(3) NOT NULL,
  "snapshot" JSONB NOT NULL,
  "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CommerceInvoice_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CommerceInvoice_amountMinor_check" CHECK ("amountMinor" >= 0),
  CONSTRAINT "CommerceInvoice_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "CommerceOrder"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "CommerceInvoice_orderId_key" ON "CommerceInvoice"("orderId");
CREATE UNIQUE INDEX "CommerceInvoice_invoiceNumber_key" ON "CommerceInvoice"("invoiceNumber");
CREATE INDEX "CommerceInvoice_issuedAt_idx" ON "CommerceInvoice"("issuedAt");
