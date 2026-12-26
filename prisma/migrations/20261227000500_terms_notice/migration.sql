-- Additive: per shop, when the notice about the changed terms was first shown in the app and when it was closed.
ALTER TABLE "ShopTenant" ADD COLUMN "termsNoticeShownAt" TIMESTAMPTZ, ADD COLUMN "termsNoticeClosedAt" TIMESTAMPTZ;
