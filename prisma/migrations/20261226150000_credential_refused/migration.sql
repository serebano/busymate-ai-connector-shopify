-- Additive: when the sign-in server refused the stored token. NULL = not refused.
ALTER TABLE "BmaiCredential" ADD COLUMN "refreshRefusedAt" TIMESTAMPTZ;
