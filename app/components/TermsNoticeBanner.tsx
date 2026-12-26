import { useEffect, useState } from "react";
import { Banner, Box } from "@shopify/polaris";
import { LocalTime } from "./LocalTime";
import { TERMS_URL, type TermsNotice, type TermsNoticeEvent } from "../lib/termsNotice";

const report = (event: TermsNoticeEvent) =>
  fetch("/api/terms-notice", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event }),
  }).catch(() => undefined);

/** One notice on every admin page. Close hides it for the shop; it is never an agreement (lib/termsNotice.ts). */
export function TermsNoticeBanner({ notice }: { notice?: TermsNotice | null }) {
  const [closed, setClosed] = useState(false);
  const visible = Boolean(notice) && !closed;
  const unrecorded = visible && !notice?.shown;
  useEffect(() => {
    if (unrecorded) void report("shown");
  }, [unrecorded]);
  if (!visible || !notice) return null;
  return (
    <Box padding="400" paddingBlockEnd="0">
      <Banner
        tone="info"
        title="We updated our terms"
        action={{ content: "Read the terms", url: TERMS_URL, external: true }}
        onDismiss={() => {
          setClosed(true);
          void report("closed");
        }}
      >
        <p>
          Busymate AI may check conversations for problems and for safety, from <LocalTime iso={notice.applies} dateOnly />.
        </p>
      </Banner>
    </Box>
  );
}
