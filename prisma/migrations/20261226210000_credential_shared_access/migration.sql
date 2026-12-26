-- Additive: the current access token (encrypted), so a new process does not renew the credential itself.
ALTER TABLE "BmaiCredential" ADD COLUMN "accessToken" TEXT, ADD COLUMN "accessExpiresAt" TIMESTAMPTZ;
