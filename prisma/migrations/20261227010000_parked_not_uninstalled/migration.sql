-- One row, one time: on 26 Dec 2026 23:12:39 UTC `shops:park` parked this test shop of ours, and the queue's cancel
-- function then wrote "uninstalled" over the reason. The app is installed there: an uninstall removes the sessions.
-- The second it happened in is part of the condition, so a real uninstall is never rewritten.
UPDATE "ShopTenant" t SET "inactiveReason"='parked'
WHERE t."shop"='busymate-ai-review-test-5.myshopify.com' AND t."inactiveReason"='uninstalled'
  AND t."inactiveAt">='2026-12-26 23:12:39+00' AND t."inactiveAt"<'2026-12-26 23:12:40+00'
  AND EXISTS(SELECT 1 FROM "Session" s WHERE s."shop"=t."shop");
