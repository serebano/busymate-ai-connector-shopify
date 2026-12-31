# Changelog

Newest first. Each entry names the app-repo commit on `main`, the Shopify app version
it released (Dev Dashboard → Versions) and the host build serving
`https://store.busymate.ai`.

## 2026-12-31 — the Busymate AI icon instead of the green speech bubble

Listing icon, favicon and the mark on the public start page. Connector host only: no Shopify app
version, no migration. The listing icon itself is uploaded by hand in the Shopify dashboard.

## 2026-12-30 — Shopify packages updated

Connector host only: no Shopify app version, no migration.

## 2026-12-30 — an address change never drops or keeps a line silently

Connector host only: no Shopify app version, no migration. Afterwards the connectors that stored the
old tool description have to be reconnected and published.

- A new street cleared the apartment, company and phone when the assistant left them out (#161). Now
  nothing is written until each is stated: a value, or empty to remove it. Lines left out of a smaller
  change (a city with its postal code) stay. The order's old address is not read for this.

## 2026-12-27 — park our own test shops

Connector host only: no Shopify app version, no migration.

- `npm run shops:park` takes a shop of ours out of every job, meter and health count and archives its
  workspace. The app stays installed; token, row and data stay. `--back` provisions it again, and so
  does opening the app in that shop's admin. Preview unless `--apply`; a paid plan needs `--with-plan`.
- Never uninstall a test shop to tidy up: Shopify then sends `shop/redact` and the workspace is erased.

## 2026-12-26 — all processes share one access token

Connector host only: no Shopify app version. One additive migration
(`20261226210000_credential_shared_access`), applied BEFORE the new image starts.

- Every training is a new process and renewed the shared credential itself (31 renewals in three
  minutes on 2026-12-26). The current access token is now stored encrypted next to the refresh
  token and used by all processes until shortly before it ends.

## 2026-12-26 — an interrupted credential renewal heals by itself

Connector host only: no Shopify app version, no extension or config change. One additive
migration (`20261226150000_credential_refused`), applied BEFORE the new image starts.

- On 2026-12-07 our edge answered one token renewal with 502. The app kept the attempt marker and
  refused every later renewal, so new setups, training and the usage meter failed until a person
  stepped in (Shopify review, requirement 2.1.1).
- The next renewal now takes the marker over and repeats it with the same stored token (SETUP.md §4).
  A refused token is recorded once and never presented again. `GET /api/setup/health` shows both.
- Tests: `test/bmaiToken.test.ts`, `test/bmaiToken.postgres.test.ts` (real processes, killed mid-renewal),
  `test/setupHealth.test.ts`.

## 2026-11-29 — one install, one workspace: the plan report never provisions

Connector host only: no Shopify app version, no extension or config change, no migration.

- Every fresh install made two workspaces for the shop 2 ms apart (`shop-<handle>` + an orphan
  `<handle>`): the Home loader's billing reconcile reported the plan through a slug-less
  `provision_partner_tenant` while the install's provision was still running (busymate-ai-src#7402).
- The plan report is now `record_only` (the platform records the plan on the shop's existing
  workspace, never creates one); the billing sync reports only once the shop has its workspace; the
  install's provision re-reports, record-only, a plan that changed while it ran.
- Needs busymate-ai-src#7405 live first (the MCP tool refuses an unknown `record_only` before it).
- Tests: `test/provision.test.ts` (#7402 block), `test/billingStatePlanReport.test.ts` (#7402 case).

## 2026-11-29 — the workspace is named after the shop, on every provision

Connector host only: no Shopify app version, no extension or config change, no migration.

- Every provision (install, reinstall, Reconnect, re-auth) reads the shop's name once and sends it as
  `name` to `provision_partner_tenant`: a new workspace is named after the shop, and one still named
  after its handle is renamed (a merchant's own name is kept). The hand-off then says "passing your
  request to the <shop name> team", not the handle (busymate-ai-src#7315).
- Needs busymate-ai-src#7321 live first (the MCP tool refuses an unknown `name` before it).
- Tests: `test/provision.test.ts` ("every provision … names the workspace after the shop").

## 2026-11-26 — ECO-03 v2 residual: a v2 actor token serves one call, reads included

Connector host only: no Shopify app version, no extension or config change, no migration.

- `/mcp` now burns the v2 jti on every `tools/call`, not only on confirmed writes. A replayed
  v2 read is refused before any Admin GraphQL call (`-32001 … credential already used`), the
  same as v3 and guest bindings. One signed token = one call, for every credential version.
- Safe only with busymate-ai-src#6867 live: the platform's test-account checker, the last v2
  token reuser, now mints one v2 token per call (the agent, support-tier and probe paths
  already did).
- Tests: `test/mcpSingleUse.test.ts` ("a replayed v2 read is refused").

## 2026-11-26 — Free plan: 25 resolutions a month, then conversations route to your team

- The promise on the listing and pricing page is now built (docs/BILLING.md "Free plan limit"):
  Free and "no plan selected" shops count against 25 resolutions per billing cycle (Partner API
  cycle of the Free contract, else monthly from install); at 25 the meter records the
  team-routing hold on the workspace (`set_partner_shop_limit`, busymate-ai-src#6879) until the
  cycle ends; a reset or upgrade lifts it. Home and Billing show a limit banner with Upgrade
  (Shopify's plan page). The meter timer now covers every installed shop, not only active plans.
- Needs busymate-ai-src#6880 live for the hold to take effect; before that the record is refused
  and retried hourly (no behaviour change, no error to the merchant).
- Tests: `test/freeLimit.test.ts`, `test/usageBilling.test.ts` (Free limit suite).

## 2026-11-26 — admin layout shift and App Bridge loaded once (red-team F5)

Server-rendered admin only: no Shopify app version, no extension or config change, no migration.

- **App Bridge once, no parser-blocking body scripts:** the admin layout no longer uses the SDK's `AppProvider`.
  It rendered a second `app-bridge.js` tag and a `polaris.js` tag (Polaris web components, 149 KB br) as
  parser-blocking scripts at the top of `<body>`. The admin document now has ONE script tag (was 3): `app-bridge.js`,
  first in `<head>` (`root.tsx`), only on `/app/…` (public legal/landing/login pages skip it). App Bridge still
  preloads `polaris.js` itself, asynchronously (measured live 2026-11-26); that load is Shopify's, not ours. Admin nav
  clicks still route client-side (`AppBridgeNavigation`, the `shopify:navigate` listener).
- **Home no longer shifts when App Bridge answers:** the embed card and the checklist rendered "Checking your
  theme" first and grew when `shopify.app.extensions()` answered (CLS 0.128 at 390 px; live after: 0 on Home, at most 0.002 on any admin page). Home now renders the last
  known answer (`ShopTenant.embedConfirmedAt`, set = on) and reports a changed answer once
  (`POST /api/embed-status`, session token, shop from the session). Test: `test/appBridgeOnce.test.ts`.

## 2026-11-26 — embedded admin accessibility: document title, main landmark, h1; Conversations on a phone (audit G5, inventory F8–F10)

Server-rendered admin only: no Shopify app version, no extension or config change.

- **G5 (axe 0 violations wanted on every admin page):** the embedded document now has a `<title>` ("Conversations ·
  Busymate AI"), one `main` landmark around the routed page and a visually hidden `h1` with the same words as the
  TitleBar (the visible title stays in Shopify's chrome). One table, `app/lib/adminPageTitle.ts`, feeds the layout's
  `meta` and the `h1`; a test keeps it equal to every route's TitleBar title.
- **F8:** at 390px "Recent conversations" and its subtitle are stacked (they ran into each other), the table drops
  "Started" and wraps its cells, so Status and the link fit without scrolling sideways.
- **F9:** a quiet chat reads "No recent activity" (was "Inactive"). The hidden, unlabeled select-all checkbox Polaris
  renders for a table with no bulk actions is removed from the tree.
- **F10:** an unknown `/app/…` path renders "This page does not exist" inside the app with **Back to Home**
  (`app/routes/app.$.tsx`, 404). The root error page links to the embedded Home when it shows inside `/app`; its
  link and muted text now meet 4.5:1 in the light scheme (the green link was 1.99:1).
## 2026-11-26 — billing: a late "cancelled" for the replaced plan no longer wipes the new plan

- On a plan change Shopify cancels the old contract and activates the new one; both `app_subscriptions/update`
  webhooks arrive within ~100 ms, often on different pods, in no guaranteed order (seen live on the billing matrix
  store). `syncBillingState` now ignores a cancelled/declined event that names a different subscription than the
  live one, so BillingState, metering and the platform plan report stay on the new plan. Server-only, no app version.

## 2026-11-26 — Home reads the embed state Shopify really reports (G2 hotfix after busymate-ai-12)

- Live `shopify.app.extensions()` names our theme extension `theme-app-extension`, not the toml handle
  `storefront-assistant`, so Home showed "Check storefront assistant status" while the embed was on. The parser now
  matches the theme extension by type and the embed by its block handle `assistant`. Server-only, no app version.

## 2026-11-26 — embed state from App Bridge, no theme scope; embed renamed "AI support chat" (audit G2, G9)

- **G2 (BFS 4.2.3, data minimization):** Home reads the app embed's state on the published theme with App Bridge
  `shopify.app.extensions()` (no access scope, works on password-protected stores, re-checked when the merchant
  returns from the theme editor). `read_themes` is dropped from `shopify.app.toml`; the server no longer reads
  the theme or fetches the storefront on Home load. Needs a new app version: existing installs lose `read_themes`
  on their next app open without a prompt (`app/scopes_update` fires).
- **G9:** the app embed's theme-editor name is "AI support chat" (14 locales, each under 25 characters, no app
  title), per the theme app extension configuration docs. The block handle (`assistant`) is unchanged, so
  embeds that are already on stay on.

## 2026-11-26 — embedded admin: save bar, back actions, inline errors (Built for Shopify 4.1.1, 4.1.4, 4.1.5, 4.2.4)

Server-rendered admin only: no Shopify app version, no extension or config change.

- **Assistant settings** uses Shopify's contextual save bar (App Bridge `<SaveBar>`): it shows while the
  names differ from the saved ones, Save and Discard live there (the page's own Save button is gone), and
  the admin holds navigation until the merchant decides. A failed save keeps the edit and the bar. The
  app's own router is guarded with `shopify.saveBar.leaveConfirmation()` (`app/lib/useLeaveGuard.ts`).
  Rules: `app/lib/unsavedChanges.ts`.
- **Errors stay and sit by the field.** An empty or too-long name is refused in the browser and again on
  the server (`brandingFieldErrors`), shown under that field in red; a failure no field explains is a
  critical banner above the form. No error toast (a toast fades). The handoff reply field shows a refused
  reply the same way.
- **Pages under Conversations** moved to `/app/conversations/handoffs/:id` and
  `/app/conversations/transcripts/:id`, so the admin keeps "Conversations" highlighted; the old
  addresses redirect. Both have the back action in Shopify's title bar (breadcrumb) with Refresh next to
  it (`app/components/ConversationTitleBar.tsx`); the 10 s background check no longer flickers Refresh.
- **Loading and empty states.** Shopify's loading bar runs while any page of the app loads
  (`AdminLoadingBar`, App Bridge Loading API). Cards share one empty state (`EmptyCardState`); the
  Conversations empty state no longer renders an image element with an empty source.
- Tests: `test/settingsSaveBar.test.ts` (save bar, inline errors, leave guard, in a DOM),
  `test/unsavedChanges.test.ts`, `test/adminNavigation.test.ts`.

## 2026-11-26 — a signed actor credential runs ONE call of ONE tool (ECO-03, P1 security)

- `app/mcp/auth.ts` now carries the verified v3 `tool` claim (actor token and guest binding) and the
  credentials' single-use ids through `resolveCaller`. `app/mcp/route.ts` refuses a `tools/call` whose
  tool differs from the signed one (-32001) before any lookup or side effect, then burns the jti in the
  app's own Postgres (`ActorJti`, unique insert, kept until exp + 10 s skew, swept opportunistically)
  before `adminForShop`. A replay — on any replica — or a store error is refused (-32001).
- v3 ids are always single-use (the platform mints one per call; its retries resend only when
  `tools/call` provably did not start). A v2 id (no tool claim) is burned for a confirmed write only:
  the platform's unattended test-account check reuses one unconfirmed v2 token for several reads.
- Migration `20261126120000_actor_jti` must be applied before the new image serves traffic.
- Tests: `test/mcpSingleUse.test.ts` (A→B refused, replay refused, expired refused, positive paths,
  dual-sign strip, store failure) + `test/actorJti.postgres.test.ts` (racing replicas, sweep).

## 2026-11-11 — guests keep their tools on a v3 workspace: signed guest binding (busymate-ai-src#3156)

- On a workspace with the `actor_token_v3` switch on, a guest's public call carries no identity token, only
  the signed guest binding in `X-Bmai-Binding`: ES256 with the same public key set, its own
  `typ: bmai-binding+jwt` (an actor verifier refuses it), exactly `iss aud tenant_id connector_id
  actor_kind:"anonymous" tool iat nbf exp jti` and nothing else (no `sub`, `idp`, session or `confirmed`).
- `app/mcp/auth.ts` verifies it only when the call carries no other credential, binds the shop from its
  `(tenant_id, connector_id)` and resolves a guest (`customerId: null`, never confirmed), so only public tools
  run. A bad binding is refused (-32001), never downgraded. The platform's binding vector is pinned in
  `test/guestBinding.test.ts`.
- `app/mcp/actorTokenV3.ts` is re-copied from the platform signer (adds the binding and #3353's host-context
  claim checks). `/api/bmai/status` declares `guestBinding: true`.
- After this release is live, Shopify workspaces can have `actor_token_v3` switched on.

## 2026-10-29 — connector accepts the v3 signed customer token (busymate-ai-src#3103)

- The MCP connector now also verifies Busymate AI's `bmai.actor/3` token: ES256 against the public key set
  `https://busymate.ai/.well-known/bmai-actor-jwks.json` (cached 5 min), pinning `typ`, `iss`, exact `aud`,
  `tenant_id`, `connector_id`, `idp`, `actor_kind: identified` and a lifetime of 120 s or less
  (`app/mcp/actorTokenV3.ts`, vendored verbatim from the platform signer; the platform's public conformance
  vector is pinned in `test/actorTokenV3.test.ts`).
- Accepted in `Authorization` or `X-Bmai-Actor`. With both v2 and v3 present, v3 decides only when it verifies
  and names the same shop and customer; a bad v3 header never breaks the v2 call. v2 HS256 is unchanged.
- `/api/bmai/status` declares `actor: 3` / `actorVersions: [2, 3]`. The platform sends v3 only to workspaces
  with its `actor_token_v3` switch on (default off); no live shop changes behaviour until then.
- Known dependency: on a switched-on workspace guests get no identity token, and this connector binds the shop
  from that token, so Shopify workspaces stay switched off until the connector binds guests another way.

## 2026-10-24 — shopper chat: Online Store products only, latest-order tracking, return-policy fact (src#2624 review X2/S1/S7)

- **X2:** `search_products`, `get_product` and the trained catalog only include products published to the
  Online Store (`onlineStoreUrl` or `publishedAt`; `published_status:published` in the search). "The Hidden
  Snowboard" (active, published nowhere, in every generated test store) is no longer recommended or linked
  (it was a 404). A re-train replaces the catalog source by key, which purges already-trained unpublished products.
- **S1:** `track_fulfillment` / `get_order_status` take an optional `order_number`; without it a signed-in
  shopper gets their most recent order plus a list of their other recent orders.
- **S7:** the order-help knowledge states the store's return policy as a fact (published → under Store
  policies; none → "the store has not published a return policy") instead of only offering a person.

## 2026-10-24 — independent-review round: billing truth, embed truth (src#2624 reviewer F24/F25)

- **Billing (F24, 1.2.2):** the plan is read live from Shopify's `currentAppInstallation.activeSubscriptions`
  on every Home and Billing load; after a reinstall (Shopify cancelled the subscription) the app shows "No plan
  selected" and asks for a plan. The Partner API (which kept returning the cancelled contract) is enrichment only.
- **Embed (F25, 5.1.2):** the app-embed state is read from the main theme's `config/settings_data.json`
  (`read_themes`, read-only); the stored "It's switched on" confirmation is gone; "Open App embeds" always
  deep-links with `activateAppId`. Needs a new app version (scope) — existing installs approve `read_themes`.

## 2026-10-23 — Home right after install shows progress (src#2624 final)

- The first Home paint can land before the ~2 s install lifecycle finishes; Home now re-reads every 1.5 s while
  the setup runs (≤ 60 s, then the 5 s activation loop), the badge reads "Setting up" / "Activating" with a progress
  mark instead of "Provisioning", and step 1 says what is happening.

## 2026-10-23 — owner changes before the review (busymate-ai-src#2631, #2624 reviewer W3/W12/W13)

- **No returns access:** `read_returns`/`write_returns` dropped from `[access_scopes]` (install consent shows no
  returns); the `start_return` tool and its `returnCreate` path are removed. The delegated, confirm-gated writes
  registered with the platform are exactly the proven ones: `cancel_order`, `update_shipping_address`
  (refunds, discounts and draft orders are no longer offered to the assistant).
- **Powered by:** the shop's App Store plan is sent with every `provision_partner_tenant` (install, reinstall,
  Reconnect) and whenever the billing sync sees the shoppers-visible plan change; the platform shows the
  Free-plan link only on Free.
- **Store connection:** a re-publish (`pending` runtime after Re-train/Reconnect) shows Connected with an
  "applying your latest changes" note and the page re-reads by itself; a failed read shows "Checking".
  Copy: no "start a return … or refund".
- **Plurals:** "1 policy", "1 page", "1 product".

## 2026-11-19 - theme extension: fallback link goes to /chat/w/<slug>

The storefront fallback link (shown only when the launcher cannot mount) now opens `https://busymate.ai/chat/w/<slug>` instead of `/support/<slug>`, which Busymate redirects permanently (no user-visible /support address anywhere). The launcher, frame and App Proxy are unchanged. Released as a new Shopify app version (extension only).

## 2026-10-04 — 0.1.17: store knowledge never goes stale (#52)

Re-training only happened on install, `products/*`, a scope grant or a manual Re-train, so 11 of 13
shops were older than 7 days and every platform republish for them failed the 168 h
`knowledge-citations` launch preflight; a policy or page edit (no Shopify webhook exists for either)
never reached the assistant.

- **Event-driven:** `shop/update` now re-trains (debounced per shop, like `products/*`). Collections,
  inventory and theme content are not part of the snapshot, so they are not subscribed.
- **Backstop:** `scripts/kb-freshness.ts` as the k8s CronJob `shopify-kb-freshness` (ns `bmai`; originally a systemd timer on the retired droplet)
  (every 6 h, jittered) re-trains active shops older than 72 h, spaced and capped per run; shops
  Shopify answers 404 on admin + storefront are marked inactive and never retried; every run is a
  `KbFreshnessRun` ledger row with counts. Idempotent (re-read before training, run lease).
- **Uninstall:** `app/uninstalled` marks the shop inactive before the platform suspend and cancels any
  queued re-train; `retrainNow` refuses inactive/suspended shops; a reinstall clears the marker.
- **Monitoring:** `GET /api/kb/health` — 503 when an active shop is > 96 h old, never trained, or no
  backstop run finished in 14 h; judged externally by busymate-ai's `v2-infra-deadman` (`shopify-kb`).
- A thrown Shopify `Response` is now persisted as `Shopify <status>`, not `[object Response]`.
- `npm run tenants:reconcile` never re-provisions an inactive (deleted-on-Shopify) store.

Live 2026-10-04 (host `baa8471` + follow-up): first backstop run re-trained 2, marked the 5 deleted
`app-review-*` stores inactive and surfaced 4 orphaned tenants (`tenant … not found`, live stores);
`tenants:reconcile --apply` re-provisioned those 4 (trained in the same publish). `/api/kb/health`
went 503 → 200 (8 active, 0 stale).

Migration `20261004150000_kb_freshness` (additive). Needs a Shopify app version for the
`shop/update` subscription.

## 2026-10-02 — 0.1.16: store record read moves to the Busymate AI project

Busymate AI moved to its own Supabase project (`api.busymate.ai`) at 2026-10-02 08:42 Chisinau. The
listing read in `app/lib/storeListing.server.ts` still defaulted to the devtools host
(`api.busymate.net/rest/v1`); the host env sets no `BUSYMATE_STORE_API_URL`, so it read a frozen copy
of `store_apps` (seen at 14:24Z). The default URL and its public publishable key now name the Busymate
AI project. `test/storeListing.test.ts` pins the host. Server-only, so no Shopify app version is needed.

## 2026-10-02 — 0.1.15: Home re-checks while the runtime settles; webhooks never 5xx on a dead session; webhook + token compliance proof; requirements matrix

Owner order 2026-10-02 "make the Shopify connector 100% ready" (busymate-devtools#3995).

**Home stale badge after a reinstall** (found live on `busymate-ai-review-test-7`, app 0.1.14): right
after a reinstall Home painted "1/4 done · Activating" and "Assistant provisioned: To do — waiting to
become active" while "Turn on the storefront assistant" was already ENABLED — the platform's
`/api/embed-status` answered `frameable:true` before the runtime-readiness read said `ready` — and no
self re-check ran, because the re-check was tied to the HOLD (`activating`), which is off whenever the
CTA is offered. The badge stayed stale until a manual reload ("2/4 · Live").

- `app/lib/homeActivation.ts` now returns `{ embedReady, activating, recheck }`: the RE-CHECK condition
  is separate from the HOLD condition. Home keeps re-checking (5 s × 5 min, then 30 s) whenever the
  runtime is not yet `ready` — pending / orphaned / unverified / null while published, or not published
  at all — even while the CTA is offered; the "being activated" banner stays tied to the hold only. A
  runtime `error` is the one settled non-ready state and is never re-polled (Retry setup re-runs the
  lifecycle). `app/routes/app._index.tsx` wires `useActivationRecheck(data.recheck)`.
- `app/lib/runtimeReadiness.ts`: the pending / unverified copy no longer says "Refresh to check again"
  (the page checks by itself).
- `test/homeActivation.test.ts`: the reinstall case (published, runtime pending, frameable true →
  embedReady true, activating false, recheck true), the ready case (recheck false) and an exhaustive
  arm sweep (`recheck === activating || runtime not settled`; an offered CTA is never "activating").

**Webhooks never answer 5xx on a dead session** (owner item d). `authenticate.webhook` loads the
shop's offline session and, under expiring offline tokens, REFRESHES it first; after an uninstall, or
for a shop whose refresh token Shopify no longer honours, that refresh fails and the library throws a
500 — Shopify retries, then DELETES the subscription after 8 failures. 0.1.13 moved
`app/uninstalled` and the three GDPR topics off that path; 0.1.15 moves EVERY webhook route:

- `app/routes/webhooks.domains.tsx`, `webhooks.app_subscriptions.update.tsx`,
  `webhooks.app.scopes_update.tsx`, `webhooks.kb.products.tsx`, `webhooks.kb.orders.tsx` verify the
  HMAC with `authenticateWebhookWithoutSession` and ack 200 at once; the Admin-API work (the domains
  refresh, the re-train) already ran in the background through `unauthenticated.admin(shop)` with
  its own error handling, and `app/scopes_update` records the new scope set on the offline session
  row by its deterministic id (`offlineSessionId(shop)`, `app/lib/webhookAuth.ts`) without loading or
  refreshing it.
- `test/webhookAuth.test.ts` derives the route list from `app/routes/webhooks.*.tsx` (no webhook
  route may import `authenticate.webhook`); `test/webhookRoutes.test.ts` drives every route's action
  with HMAC-signed deliveries for a shop whose offline session is EXPIRED or MISSING: 200 on each
  topic, 401 on a bad HMAC, and the session store is never read.
- `scripts/webhook-probe.ts` (`npm run webhooks:probe`): the HMAC-signed synthetic delivery run from
  the host — seeds `probe-expired-<ts>.myshopify.com` with an EXPIRED offline session in the app DB,
  POSTs every topic to `127.0.0.1:<port>`, checks 200 / 401, deletes the synthetic rows; value-blind.
- `scripts/offline-token-audit.ts` (`npm run tokens:audit`): read-only, value-blind counts of the
  `Session` table — offline sessions, permanent (`expires IS NULL`), without a refresh token, expired
  now — the check SETUP §3c asks for after `tokens:cycle`.
- Live results + the expiring-offline-token audit: `docs/review/2026-10-02-webhooks-proof.md`.
  Requirements matrix (every numbered App Store requirement with status + evidence):
  `docs/review/requirements-matrix.md`.

Server-side only; no Shopify app version is released by this change.

## 2026-10-02 — 0.1.14: Home holds the embed CTA and re-checks while the tenant is still provisioning (review 5.1.2, audit of the 2026-09-24 screencast 2)

Reproduced on 2026-10-02 on a fresh install (`busymate-ai-review-test-6`, app 0.1.13): Home's first
paint landed ~5 s after the install while `afterAuth` was still publishing the tenant. The row still
read `provisionState: "pending"`, so `published` was false and (a) the self re-check never started —
Home sat on "0/4 done · Provisioning" until a manual reload — and (b) `embedCtaReady(null, null)`
answered true, so "Turn on the storefront assistant" was ENABLED for a tenant that did not exist yet.
That is the reviewer's second 2026-09-24 screencast frame for frame.

- `app/lib/homeActivation.ts`: the ONE derivation of `embedReady` + `activating`. A tenant that is
  not published yet (`pending`, `suspended` during a reinstall) is activating: the CTA is held and
  Home re-checks by itself (5 s × 5 min, then 30 s with Retry setup) until it is published AND the
  platform says the chat can be framed. A provisioning `error` holds the CTA without the spinner
  (the "Provisioning needs attention" banner with Retry setup already covers it).
- `app/routes/app._index.tsx` uses it; `test/homeActivation.test.ts` pins every arm.

Server-side only; no Shopify app version is released by this change.

## 2026-09-25 — 0.1.13: uninstall and GDPR webhooks no longer answer 500 after the offline token expires (busymate-devtools#3731)

Commit `50d3c6a` on `main`; host deployed 2026-09-25 03:53 UTC (SETUP §3b). No Shopify app
version was released: the change is server-side only.

Found during the 5.1.2 live acceptance run: the Dev Dashboard showed a 51.4 % webhook
failure rate. `authenticate.webhook` refreshes an expired offline token before it returns,
and after an uninstall that refresh fails, so `app/uninstalled` and the compliance topics
answered 500 whenever the shop's token was more than about 55 minutes old. The tenant was
never suspended, the sessions were never purged, and `shop/redact` could never run.

- `app/lib/webhookAuth.ts`: `authenticateWebhookWithoutSession` checks what the library
  checks first (POST, HMAC over the raw body, the required headers) and never loads or
  refreshes a session. The topic is normalised the same way (`app/uninstalled` →
  `APP_UNINSTALLED`).
- `webhooks.app.uninstalled.tsx` and `webhooks.compliance.tsx` use it. Other webhook routes
  keep `authenticate.webhook`, because they call the Admin API.
- `test/webhookAuth.test.ts`: signature, fail-closed 401/400/405, topic keys, and a pin
  that the two routes never call `authenticate.webhook`.

## 2026-09-25 — 0.1.12: Shopify review 5.1.2 — the storefront chat never opens "refused to connect" (busymate-devtools#3718)

App Review paused (ref 132497) on 5.1.2: the app embed's chat showed "busymate.ai refused
to connect" in the Theme Editor, and the widget was gone after a reopen. The causes were on
our side (platform readiness deadlock on reinstall, a publish-to-frameable window, legacy
allowlists without the Theme Editor frames, an orphaned tenant); the platform half ships in
busymate-devtools (`fix/shopify-512`). This app half:

- **afterAuth is idempotent** (`authNeedsProvision`): expiring offline tokens re-exchange
  about hourly and each exchange re-ran the whole lifecycle — a new published revision per
  admin open, each reopening the activation window. A live tenant is no longer
  re-published; a new, reinstalled or errored one is. A live one is CHECKED in the
  background instead (`app/lib/tenantRepair.ts`) and repaired, gated to once per shop per
  10 min, only on a definite answer:
  - **orphaned** — `get_tenant_integration` answers that the tenant is gone
    ("administration denied" / "unavailable") → a first-class `orphaned` readiness state
    (`app/lib/runtimeReadiness.ts`); no meter flag needed. Home repairs it on load too;
  - **storefront domain missing** — the store has a domain its published allowlist lacks.
  A successful publish clears the meter's `tenantUnreachableAt`, so a repaired tenant is not
  re-repaired every 10 min until the next hourly meter run.
- **`domains/create|update|destroy` webhooks** (`app/routes/webhooks.domains.tsx`, no
  scope needed; active on the next `shopify app deploy`, which also releases the
  `assistant.js` hardening below — one decision) re-read the store's domains and repair the
  allowlist when one is missing.
- **Home's "Turn on the storefront assistant"**: the platform's frameability answer
  (`/api/embed-status`, Online Store + Theme Editor chain) decides whenever it answered —
  `true` enables the CTA even while the readiness read is unverified or pending, `false`
  holds it; only an unanswered check falls back to readiness, and "couldn't ask" never
  holds it. While held, Home re-checks every 5 s for 5 min, then every 30 s with a
  "taking longer" banner and Retry setup — it never stops. One loop runs per hold
  (`app/lib/activationRecheck.ts` + `useActivationRecheck`): the first version listed
  react-router's revalidator as an effect dependency, which is a new object on every
  re-check, so the loop restarted each time and the banner never came
  (`test/activationRecheck.test.ts` drives the hook in a real data router). The embed step
  says the embed stays on only after Save.
- **Embed detector** matches the `assistant.js` asset tag + this store's `data-slug`
  (the hard-coded CDN UUID `01a04ae4…` said "off" for the live `busymate-ai-5` embed).
- **Storefront domains** (primary + others, Admin API) join the embed-origin allowlist on
  every provisioning run, so a custom-domain storefront is never refused.
- **Reconcile sweep** `npm run tenants:reconcile [-- --apply <shop>…]` (SETUP §3c-ter):
  orphaned (no flag) / stuck / domains-missing / refused tenants re-provisioned; its
  frameability check asks every custom domain too; dry-run by default.
- **Access log redaction**: `id_token`, `hmac`, `session`, `code`, `signature`, … are
  replaced in the host's request log (`app/lib/logRedact.ts`).
- **Extension (`assistant.js`) hardening, NOT released**: retries `/embed/v1.js` with
  backoff, a plain link to the hosted assistant if the loader cannot load, tolerates a null
  `document.currentScript`, re-ensures the launcher after a Theme Editor section
  re-render. Needs a new extension version; the release is held for the owner.

## 2026-09-13 — 0.1.11: zero-usage display + quiet skip for a deprovisioned tenant (#19)

Two review-store bugs found verifying the metering counter (0.1.9/0.1.10):

- **Billing page showed "Resolution usage is currently unavailable" for a
  ZERO-usage store.** `measuredCycleResolutions` required a truthy `cycleKey`
  as a proxy for "a real measurement happened" — but `meterShop`'s
  zero-resolution and Free-plan paths never populate `cycleKey` (that's its
  OWN cycle-reset bookkeeping, unrelated to display trust). A fully-validated
  `v:1` payload with a safe-integer `cycleResolutions` already proves the
  count is real on its own. Dropped the redundant, buggy gate — a genuinely
  observed zero now renders "0 of N included resolutions used" next to the
  definition, never "unavailable". `test/usageDisplay.test.ts`.
- **5 of 6 installed shops reported "resolutions unreadable" every hourly
  meter run** — their `bmaiTenantId` had drifted stale (deprovisioned/archived
  on the platform side); every read was refused
  `tenant_management_denied`. That is a KNOWN, stable condition, not a
  transient failure: the ledger now treats it as a quiet zero (never
  "unreadable"/held) and flags the shop (`ShopTenant.tenantUnreachableAt`,
  new migration `20260913130000_tenant_unreachable_flag`) so it logs ONCE on
  the first denial and ONCE on recovery — never once per run. A genuinely
  unexpected error still fails closed exactly as before.
  `app/lib/resolutionLedger.server.ts`, `test/resolutionLedger.test.ts`.

597 tests across 64 suites; typecheck, lint and production build green.

## 2026-09-13 — 0.1.10: single-flight token refresh (incident fix, #19)

- **Incident:** two concurrent MCP calls on a cold token cache each refreshed the
  shared `mgmt` OAuth credential; the edge read the second POST of the same
  rotating refresh token as replay and revoked the token family — a latent
  app-wide outage. Credential re-minted value-blind and the service restarted.
- **Fix:** `app/lib/bmaiToken.ts` coalesces concurrent refreshes into ONE shared
  in-flight grant and makes `invalidate(staleToken)` token-aware; the 401 retry in
  `app/bmai.server.ts` reuses it; `app/lib/resolutionLedger.server.ts` reads
  conversations then handoffs sequentially. Regression tests added. Full write-up:
  `docs/BILLING.md` → "Incident 2026-09-13".

## 2026-09-13 — 0.1.9: the AI-resolution metering counter (#19)

- The last review gap: `usageBilling.ts` read `get_tenant_usage`, which returns
  tenant entity counts, not a resolutions/cursor pair — usage was permanently
  unreadable. Replaced with a real producer (`app/lib/resolutionLedger.server.ts`)
  reading `list_tenant_conversations` + `list_tenant_interventions` (all
  statuses) and applying the boss-default definition (`app/lib/
  resolutionDefinition.ts`, `docs/BILLING.md`): **a billable AI resolution is a
  visitor conversation the assistant answered that ended without a human
  hand-off, and was not reopened by the same visitor within 24 hours.**
- New idempotent ledger `MeteredResolution` (`@@unique([tenantId, sessionId])`)
  — a conversation is counted at most once, ever, however many times the
  rolling recent-conversations window re-surfaces it.
- Wired the previously-unwired prepared-batch outbox (PR #28 / issue #27,
  `app/lib/meterOutbox.ts`, cherry-picked verbatim) into `meterShop`: a
  billable batch is `prepare`d, `claim`ed (30s DB-clock lease), sent to
  Shopify App Events, then `accept`ed — durable against overlapping
  timer/page-load metering and an API-success/DB-failure retry. A delivery
  whose billing snapshot changed mid-flight moves to `reconciliation`
  (dead-letter) and is surfaced as a critical Billing-page banner, never
  silently retried. Supersedes PR #28 — see `docs/BILLING.md`.
- Billing page shows the definition text next to the current-cycle count.
- New migration `20260913090000_metered_resolution_ledger` (additive).
- Tests: `test/resolutionDefinition.test.ts`, `test/resolutionLedger.test.ts`
  (new, 17 tests) + `test/meterOutbox.test.ts` (19, cherry-picked). 584 tests
  across 64 suites; typecheck, lint, production build all green;
  `meterShop`'s existing tested allowance/cap logic is unchanged.

## 2026-09-13 — 0.1.8: layout-level in-frame recovery (review 2026-09-11, Req 2.1.1)

- Reproduced live on the review store: a Home fetcher action followed by the layout
  revalidation `GET /app.data` failing as `AbortError` (client-aborted) rendered the
  root "500 Something went wrong" document inside the admin. The `/app` layout
  boundary now hands only thrown Responses (session-token bounce, redirects, 4xx)
  to the SDK's `boundary.error`; every other loader failure recovers in-frame with a
  merchant-facing banner and a reload retry that re-enters the session-token bounce.
- Home loader reads the storefront embed and the integration record concurrently
  (one round-trip instead of two), shrinking the revalidation window.
- A client-aborted request is logged as `route_aborted` (info), never counted as a
  500. Tests: `test/layoutError.test.ts`.

## 2026-09-12 — 0.1.7: safe embedded-route diagnostics

- Log allowlisted authentication/route failure metadata without queries, credentials,
  messages, stacks, headers, request bodies or customer identity. SDK response
  identity, status and recovery headers remain unchanged.
- Installed-SDK regression covers a synthetic failed offline-token exchange and
  successful retry. The unexplained idle-navigation 500 is not claimed fixed.

## 2026-09-12 — 0.1.6: refuse invalid resolution batches

- Hold the stored cursor and send no billing event for invalid resolution counts,
  empty/non-string cursors, or a positive batch repeating the stored cursor.
- App Events rejects fractional and unsafe integer units instead of rounding them.
- This defensive validation does not implement the resolution ledger, serialized
  delivery, or the Free allowance; those remain prerequisites for verified metering.

## 2026-09-12 — 0.1.5: keep session-recovery context across admin navigation

- Internal navigation now carries the authenticated shop, its supported Shopify
  admin host encoding, and embedded mode. Hard reloads enter the SDK's session-token
  bounce instead of its contextless blank bootstrap response.
- No session token is copied into links; Shopify still obtains and verifies a fresh
  token. Both navigation menu and Polaris links use the shared context.
- Regression exercises the installed SDK and verifies the recovery redirect and
  return path. Live end-to-end recovery remains a separate release check.

## 2026-09-12 — 0.1.4: preserve embedded session recovery after navigation

- Preserve constructor names during client minification. Shopify's session-token
  response boundary identifies React Router errors by name; renaming the class
  caused successful recovery responses to become a branded 200 error after hydration.
- Reproduced on the production build in Chromium: reloading bare `/app` rendered
  the error before this change, and retained recovery without browser errors after it.
- Regression executes the installed Router and Shopify boundary through the real
  minifier, including a negative control with names removed and unrelated errors.

## 2026-09-12 — 0.1.3: verify activation and reconnect existing tenants

- Home and Store connection verify the tenant's current published revision is
  applied and ready before claiming Live/Connected. Pending, failed, and
  unavailable observations remain distinct and can be refreshed.
- Reconnection updates the existing connector, and only reuses connector/provider
  IDs when the provisioned tenant is unchanged.
- Missing or failed resolution measurements display unavailable rather than zero.
- Host deployment, live verification, and review submission are recorded separately.

## 2026-09-12 — 0.1.2: chat inside Shopify's theme editor (#16)

- Publish the two exact Shopify editor ancestors alongside the store origin so
  the chat iframe works inside the nested theme preview. No wildcard origins;
  launch origins remain scoped to the assistant host.
- Install/retry and retraining share the same origin builder.

## 2026-09-12 — 0.1.1: Shopify review fixes (#16)

- Theme activation now uses the installed app's client ID, as required by Shopify's
  current deep-link contract, rather than a CDN asset UUID. Asset detection stays
  separate; missing app identity opens the manual App embeds panel.
- Includes the connector-description fix from `f7665fb`, absent from the previous
  host release. Without it, new assistants could not pass delegated-tool preflight.
- Regression coverage exercises connector rejection through publish failure and
  successful delegated connector registration through publication.
- Local validation: 53 suites / 488 tests, typecheck, lint, production build passed.
- Live verification and review submission are recorded separately after completion.

## 2026-09-02 — fix(#2132 C+D): branding save re-publishes the runtime; honest "No plan selected" billing state · `dc2e004` (PR #9) · host `store.busymate.ai` build 18:38Z

Found by the reviewer simulation on the fresh dev store
`busymate-ai-review-test-5`.

- **FAIL C — assistant rename not reflected in the widget.** Root cause: the settings save
  called only `set_tenant_branding` (the tenant ROW), but the storefront widget renders the
  PUBLISHED runtime revision, whose `brand` the platform synthesizes from that row at
  `publish_tenant_runtime` time — the save never re-published. Fix: `app/lib/brandingSave.ts`
  (set branding → the training re-publish, fail-closed: a failed publish is reported as
  "saved, but not live"); `app/lib/provision.ts` seeds the default names ONLY for a new tenant,
  so a reinstall no longer wipes the merchant's saved names. Live proof on review-test-5 after the
  host deploy: Assistant settings → "Riley Helper" → Save (POST 1.9 s) → tenant row updated
  18:39:48Z → served runtime `assistantName: "Riley Helper"` → a fresh storefront chat greets
  "Hi, I'm Riley Helper" (composer "Message Riley Helper").
- **Review risk D — Shopify "Manage apps → Billing: No plan selected" while the app said
  "Free plan".** Partner API evidence (Active Subscription API, value-blind probe on the host):
  review-test-5 has only `RELATIONSHIP_INSTALLED/UNINSTALLED` events and `activeSubscription = null`
  (no plan was ever selected there); review-test-4, where the Free plan WAS selected, has a real
  contract (`SUBSCRIPTION_CREATED` → item handle `free`, `FlatRatePrice 0.0`, a
  `legacySubscriptionId`). So under Shopify App Pricing the $0 Free plan IS a subscription once
  selected (and then shows under Manage apps); "no contract" must read "No plan selected".
  `billingGate.planSelected` + the Billing page / Home / checklist copy now say exactly that,
  with the Choose-a-plan CTA.
- Tests (RED→GREEN, run): `test/brandingSave.test.ts`, `test/provision.test.ts`,
  `test/billingGate.test.ts` — 461 passing on the host build.

## 2026-09-02 — fix: embedded actions fail closed on the client (the REAL Re-train 500) · host `store.busymate.ai`

Follow-up to the hydration fix below. Traced live in the admin iframe
with a CDP network/console trace on the fixed build: the "500 Something went wrong" after
**Re-train on my store** was NOT the hydration mismatch (that was real, and is gone — no React
#418/#425/#423 at load any more) but a **failed action fetch**.

- **Root cause** — the fetcher `POST /app/connector.data` died in transit (Chrome
  `net::ERR_NETWORK_CHANGED`; nginx logged **499**), App Bridge's fetch wrapper rejected with
  `TypeError: Failed to fetch`, and React Router turns a rejected action fetch into a **route
  error** → root ErrorBoundary → the branded 500 page inside the frame — while the server-side
  re-train had completed. Any transport failure (Wi-Fi blip, proxy, a 502 while the app restarts)
  produces the same page.
- **Fix** — `app/lib/clientAction.ts` `failClosedClientAction`: every child route with an `action`
  exports `clientAction = failClosedClientAction`, which wraps `serverAction()` and resolves a
  transport failure to `{ ok:false, error, transport:true }` (the routes' existing error toasts
  render it; thrown Responses / route error responses are re-thrown — Shopify's session-token
  bounce and redirects are untouched). The Connector page also revalidates on a transport failure
  so "Last trained" shows the real server state.
- **In-frame recovery** — `app/components/AppRouteError.tsx` `AppRouteBoundary`: every
  `app/routes/app.*.tsx` child route exports it as `ErrorBoundary`, so a loader-revalidation or
  render error shows a merchant-facing banner with **Try again** inside the app shell (NavMenu
  stays) instead of the root 500 document.
- **Tests** — `test/clientAction.test.ts` (rejection → fail-closed result with the submitted
  intent; Response / route error re-thrown; merchant-facing messages; wiring derived from the
  live route files — RED on the unwired routes), `test/appRouteError.test.ts` (SSR markup of the
  recovery banner).

## 2026-09-02 — fix: Connector 500 on Re-train (hydration mismatch) · host `store.busymate.ai`

Fixes a client-side "Something went wrong" 500 seen live when clicking **Re-train on my
store**. No code released a new Shopify version — server + client
code only.

- **Root cause** — a React **hydration mismatch**. Merchant timestamps were rendered during
  SSR with a bare `new Date(iso).toLocaleString()` (Connector "Last set up" / "Last trained",
  Conversations table, Billing trial-end). The Node host (UTC) and the merchant's browser
  (their own time zone) produced different text, so every embedded load threw React
  #418/#425/#423; inside the App Bridge iframe the hydration failure escalated to the root
  ErrorBoundary — the branded "Something went wrong" page — and the in-flight fetcher POST was
  aborted (nginx **499**). The action itself succeeded server-side; the host never returned a 500.
- **Fix** — `app/lib/formatTime.ts` (`formatServerTime`, UTC-pinned + deterministic) and
  `app/components/LocalTime.tsx` render the deterministic string on the server and the client's
  first paint (identical → clean hydration), then upgrade to the merchant's local time in a
  post-mount effect. All three routes now render `<LocalTime>`; `themeEmbed.formatTrainedAt`
  delegates to the shared formatter.
- **Fail-closed action** — `app/lib/connectorAction.server.ts` wraps the Connector action so a
  throwing re-train / re-provision resolves to `{ ok:false, error }` (an error toast) instead of
  throwing a 500 into the frame.
- **Tests** — `test/formatTime.test.ts` (deterministic + byte-identical across UTC / LA / Kolkata),
  `test/localTime.test.ts` (SSR markup == deterministic string), `test/connectorAction.test.ts`
  (the action never throws; fails closed).

## 2026-09-02 — main `0447ff3` → `ed2c9cc` → this · Shopify version **busymate-ai-5** · host `store.busymate.ai`

App Store resubmission (review reference 132497).

- **Billing (1.2.1)** — Shopify App Pricing is the only billing path: plan catalog ==
  `listing/pricing.json`, plan state from the Partner API `activeSubscription` +
  `?plan_handle=` redirect, App Events `ai_resolution` metering behind a secret-gated
  `POST /api/billing/meter` (hourly systemd timer on the host), honest plan cards.
- **Expiring offline tokens** — `@shopify/shopify-app-react-router` 2.1.0 with
  `future.expiringOfflineAccessTokens`; `Session.refreshToken` / `refreshTokenExpires`
  (encrypted at rest); background Admin calls refresh through `unauthenticated.admin`;
  `npm run tokens:cycle` cycled the 2 existing offline sessions on the host.
- **Grounded knowledge (auto-train)** — products / shop policies / pages →
  `publish_tenant_runtime.knowledge_sources` (`shopify:policies` / `shopify:products` /
  `shopify:pages`, ≤20,000 chars each, ≤40,000 total, deterministic truncation) at
  install, on product webhooks (debounced), on a scope grant and on "Re-train on my
  store"; training state on `ShopTenant` (`kb*` columns) shown on Home + Store
  connection; errors persisted and surfaced. New scope `read_legal_policies`.
- **Reinstall** — `provision_partner_tenant` `reactivated:true` → re-publish → Home "Live".
- **Onboarding / admin UX (5.1.3 / 5.1.5)** — setup checklist + theme-editor deep link,
  merchant Settings / Store connection / Conversations pages, branded error boundary,
  `/auth/login` never 500s, `/favicon.ico` + `/robots.txt`.
- **Knowledge = sellable products only** — DRAFT and ARCHIVED products no longer reach the
  assistant (seen live: "The Draft Snowboard — not published" listed to a shopper); they
  still count in the "N of M" training state. `npm run kb:retrain -- <shop>` re-trains from
  the shell through the same path as the merchant's button.
- **Platform companion (busymate-devtools supabase 750)** — the projected knowledge
  `updatedAt` is now Z-suffixed ISO; before it every trained tenant's `/support/<slug>`
  landing 404'd (widget "refused to connect") because v2's strict `z.iso.datetime()`
  rejected PostgREST's `+00:00` form. Trained stores were re-published after the fix.
- **In-app navigation** — Polaris `Link url` / `Button url` now route through React
  Router inside the admin iframe (`app/components/PolarisLink.tsx`); a raw anchor
  reloaded a bare URL the embedded auth could not serve.
- **App Proxy** — `/apps/busymate-ai/*` → `https://store.busymate.ai` (storefront identity).
- **Extension i18n** — launcher copy from `locales/*.json` (14 locales) + `t:` schema keys.
- **Listing + legal** — final listing copy ×14 in sync with the canonical store record
  (`npm run drift-check`), `docs/legal/{privacy,faq,terms}` rendered to
  `store.busymate.ai/legal/*` (nginx `/legal/terms` added).
- **Docs** — `docs/review/app-store-review-resolution.md` (1.2.1, expiring tokens,
  grounded knowledge, reinstall, App Proxy/identity, `/auth/login`, in-app navigation,
  scopes_update), SETUP §3b/§3c/§3c-bis/§3d/§11, CHECKLIST, README, CLAUDE.md.
- **CI** — workflows on Node 22 (`engines >=22`).

Shopify version busymate-ai-5 (Active, source `0447ff3`): scopes
`read_content,read_customers,read_fulfillments,read_legal_policies,read_orders,read_products,read_returns,write_orders,write_returns`,
App proxy `apps/busymate-ai → https://store.busymate.ai`, 6 webhook subscriptions,
theme extension `storefront-assistant`.
