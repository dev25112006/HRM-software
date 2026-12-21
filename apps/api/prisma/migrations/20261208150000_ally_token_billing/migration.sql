CREATE TABLE "AiTokenWallet" (
    "organizationId" TEXT NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "reservedTokens" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AiTokenWallet_pkey" PRIMARY KEY ("organizationId"),
    CONSTRAINT "AiTokenWallet_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "AiTokenPurchase" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "packageKey" VARCHAR(80) NOT NULL,
    "tokens" INTEGER NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" VARCHAR(3) NOT NULL,
    "providerPaymentId" TEXT,
    "checkoutUrl" TEXT,
    "status" VARCHAR(24) NOT NULL DEFAULT 'PENDING',
    "idempotencyKey" TEXT NOT NULL,
    "verifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiTokenPurchase_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AiTokenPurchase_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AiTokenPurchase_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AiTokenPurchase_providerPaymentId_key" ON "AiTokenPurchase"("providerPaymentId");
CREATE UNIQUE INDEX "AiTokenPurchase_idempotencyKey_key" ON "AiTokenPurchase"("idempotencyKey");
CREATE INDEX "AiTokenPurchase_organizationId_createdAt_idx" ON "AiTokenPurchase"("organizationId", "createdAt");
CREATE INDEX "AiTokenPurchase_status_createdAt_idx" ON "AiTokenPurchase"("status", "createdAt");

CREATE TABLE "AiTokenTransaction" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "purchaseId" TEXT,
    "kind" VARCHAR(24) NOT NULL,
    "amount" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "idempotencyKey" TEXT,
    "provider" VARCHAR(80),
    "model" VARCHAR(160),
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "totalTokens" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AiTokenTransaction_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AiTokenTransaction_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AiTokenTransaction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AiTokenTransaction_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "AiTokenPurchase"("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "AiTokenTransaction_purchaseId_key" ON "AiTokenTransaction"("purchaseId");
CREATE UNIQUE INDEX "AiTokenTransaction_idempotencyKey_key" ON "AiTokenTransaction"("idempotencyKey");
CREATE INDEX "AiTokenTransaction_organizationId_createdAt_idx" ON "AiTokenTransaction"("organizationId", "createdAt");
CREATE INDEX "AiTokenTransaction_organizationId_userId_createdAt_idx" ON "AiTokenTransaction"("organizationId", "userId", "createdAt");
