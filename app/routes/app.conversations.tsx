import type { LoaderFunctionArgs } from "react-router";
import { useLoaderData } from "react-router";
import {
  Badge,
  Banner,
  BlockStack,
  Card,
  IndexTable,
  InlineGrid,
  Layout,
  Link,
  Page,
  Text,
} from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { listTenantConversations, listTenantInterventionsAll } from "../lib/tenantRead.server";
import { conversationStatus, handoffStatus } from "../lib/conversationStatus";
import { storefrontPublicForShop } from "../bmai.server";
import { hostedWebFor } from "../lib/storefrontPassword";
import { LocalTime } from "../components/LocalTime";
import { AppRouteBoundary } from "../components/AppRouteError";
import { EmptyCardState } from "../components/EmptyCardState";

// Embedded-frame contract (#retrain-500): a route error recovers in-frame, never
// the root 500 page.

/** The handoff reason wraps (max three lines) so the row's action stays in view. */
const REASON_CELL = {
  whiteSpace: "normal",
  overflowWrap: "anywhere",
  minWidth: "10rem",
  maxWidth: "22rem",
  display: "-webkit-box",
  WebkitLineClamp: 3,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
} as const;

/**
 * The read-only tables (no bulk actions): Polaris still renders its select-all
 * checkbox, unlabeled, in the hidden bulk-actions bar; with nothing to select it
 * is removed from the tree (inventory F9). On a phone (inventory F8) the
 * conversations table drops "Started" (the transcript shows it) and lets cells
 * wrap, so Status and the link fit 390px without scrolling sideways. The CSS is a
 * string literal at its <style> sink in ConversationsPage (never a variable), so no
 * runtime value can reach dangerouslySetInnerHTML.
 */

export const ErrorBoundary = AppRouteBoundary;

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const tenant = await prisma.shopTenant.findUnique({ where: { shop: session.shop }, select: { bmaiTenantId: true, slug: true } });
  const [conversations, handoffs, storefrontPublic] = await Promise.all([
    listTenantConversations(tenant?.bmaiTenantId, 25),
    listTenantInterventionsAll(tenant?.bmaiTenantId),
    // busymate-ai-src#2704 — no public assistant page while the storefront is password-protected.
    storefrontPublicForShop(session.shop).catch(() => null),
  ]);
  // Status is decided once, on the server, so SSR and hydration agree.
  const now = Date.now();
  return {
    provisioned: Boolean(tenant?.bmaiTenantId),
    conversations: { ...conversations, rows: conversations.rows.map((row) => ({ ...row, status: conversationStatus(row, handoffs.rows, now) })) },
    handoffs,
    servingHost: tenant?.slug && hostedWebFor(storefrontPublic) ? `https://${tenant.slug}.busymate.ai` : null,
  };
};

export default function ConversationsPage() {
  const data = useLoaderData<typeof loader>();
  const convs = data.conversations.rows;
  const open = data.handoffs.rows.filter((handoff) => ["requested", "acknowledged", "active"].includes(handoff.status));
  const closed = data.handoffs.rows.filter((handoff) => ["resolved", "dismissed"].includes(handoff.status));
  return (
    <Page>
      <TitleBar title="Conversations" />
      <style dangerouslySetInnerHTML={{ __html: `.bm-readonly-table .Polaris-IndexTable__BulkActionsWrapper{display:none}
@media (max-width:30.6em){.bm-conversations th:first-child,.bm-conversations td:first-child,.bm-conversations [data-index-table-sticky-heading]:first-child{display:none}.bm-conversations td{white-space:normal}}` }} />
      <Layout>
        <Layout.Section>
          <BlockStack gap="400">
            {!data.provisioned ? (
              <Banner tone="warning" title="Your assistant is still being set up">
                <p>Conversations appear here once provisioning completes (see Home).</p>
              </Banner>
            ) : null}
            {data.handoffs.error ? (
              <Banner tone="critical" title="Could not load handoffs">
                <p>{data.handoffs.error}</p>
              </Banner>
            ) : null}
            {data.conversations.error ? (
              <Banner tone="critical" title="Could not load conversations">
                <p>{data.conversations.error}</p>
              </Banner>
            ) : null}

            <Card padding="0">
              <BlockStack gap="0">
                <div style={{ padding: "var(--p-space-400)" }}>
                  <InlineGrid columns="1fr auto" alignItems="center">
                    <Text as="h2" variant="headingMd">
                      Open human handoffs
                    </Text>
                    <Badge tone={open.length ? "attention" : "success"}>{`${open.length} open`}</Badge>
                  </InlineGrid>
                </div>
                {open.length === 0 ? (
                  <EmptyCardState heading="No shopper is waiting for a person">
                    When the assistant is not confident it offers a handoff. Open a request here to read the
                    conversation, claim it, and reply to the customer.
                  </EmptyCardState>
                ) : (
                  <div className="bm-readonly-table">
                  <IndexTable
                    resourceName={{ singular: "handoff", plural: "handoffs" }}
                    itemCount={open.length}
                    selectable={false}
                    headings={[{ title: "Requested" }, { title: "Status" }, { title: "Reason" }, { title: "Conversation" }]}
                  >
                    {open.map((h, i) => (
                      <IndexTable.Row id={h.id} key={h.id} position={i}>
                        <IndexTable.Cell><LocalTime iso={h.requestedAt} /></IndexTable.Cell>
                        <IndexTable.Cell>
                          <Badge tone={handoffStatus(h.status).tone}>{handoffStatus(h.status).label}</Badge>
                        </IndexTable.Cell>
                        <IndexTable.Cell>
                          {/* Review re-check 2026-10-26: IndexTable cells never wrap, so a long reason
                              (the shopper's note + reply email) pushed "Open conversation" off the card
                              behind a horizontal scrollbar. Wrap it, at most three lines. */}
                          <div title={h.reason ?? undefined} style={REASON_CELL}>{h.reason ?? "—"}</div>
                        </IndexTable.Cell>
                        <IndexTable.Cell>
                          <Link url={`/app/conversations/handoffs/${encodeURIComponent(h.id)}`}>Open conversation</Link>
                        </IndexTable.Cell>
                      </IndexTable.Row>
                    ))}
                  </IndexTable>
                  </div>
                )}
              </BlockStack>
            </Card>

            {closed.length ? <Card>
              <BlockStack gap="300">
                <Text as="h2" variant="headingMd">Recent completed handoffs</Text>
                <Text as="p" tone="subdued">Read the customer and team messages after a request is closed.</Text>
                {closed.map((handoff) => <InlineGrid columns="1fr auto" gap="300" alignItems="center" key={handoff.id}>
                  <BlockStack gap="100">
                    <Link url={`/app/conversations/handoffs/${encodeURIComponent(handoff.id)}`}>{handoff.reason ?? "Customer conversation"}</Link>
                    <Text as="p" tone="subdued"><LocalTime iso={handoff.requestedAt} /></Text>
                  </BlockStack>
                  <Badge>{handoffStatus(handoff.status).label}</Badge>
                </InlineGrid>)}
              </BlockStack>
            </Card> : null}

            <Card padding="0">
              <BlockStack gap="0">
                <div style={{ padding: "var(--p-space-400)" }}>
                  {/* Stacked (inventory F8): side by side the two texts ran into each other at 390px. */}
                  <BlockStack gap="100">
                    <Text as="h2" variant="headingMd">
                      Recent conversations
                    </Text>
                    <Text as="p" tone="subdued">Read customer conversations here in Shopify.</Text>
                  </BlockStack>
                </div>
                {convs.length === 0 ? (
                  <EmptyCardState heading="No conversations yet">
                    Once the storefront assistant is on, every shopper conversation is listed here with its start and
                    last-activity time.
                  </EmptyCardState>
                ) : (
                  <div className="bm-readonly-table bm-conversations">
                  <IndexTable
                    resourceName={{ singular: "conversation", plural: "conversations" }}
                    itemCount={convs.length}
                    selectable={false}
                    headings={[{ title: "Started" }, { title: "Last activity" }, { title: "Status" }, { title: "Conversation" }]}
                  >
                    {convs.map((c, i) => (
                      <IndexTable.Row id={c.sessionId} key={c.sessionId} position={i}>
                        <IndexTable.Cell><LocalTime iso={c.startedAt} /></IndexTable.Cell>
                        <IndexTable.Cell><LocalTime iso={c.lastActiveAt} /></IndexTable.Cell>
                        <IndexTable.Cell><Badge tone={c.status.tone}>{c.status.label}</Badge></IndexTable.Cell>
                        <IndexTable.Cell>
                          <Link url={`/app/conversations/transcripts/${encodeURIComponent(c.sessionId)}`}>Read assistant chat</Link>
                        </IndexTable.Cell>
                      </IndexTable.Row>
                    ))}
                  </IndexTable>
                  </div>
                )}
              </BlockStack>
            </Card>
          </BlockStack>
        </Layout.Section>
        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="200">
              <Text as="h3" variant="headingSm">
                What is collected
              </Text>
              <Text as="p" tone="subdued">
                Shopper messages and the assistant&apos;s replies, the signed-in shopper&apos;s Shopify customer id (for
                their own orders only), and any handoff request. Order data is read live from Shopify and not stored by
                the app. Shoppers can ask you to export or erase their data; Shopify&apos;s privacy webhooks carry that
                out automatically.
              </Text>
              {data.servingHost ? (
                <Link url={data.servingHost} target="_blank">
                  Open your assistant
                </Link>
              ) : null}
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
