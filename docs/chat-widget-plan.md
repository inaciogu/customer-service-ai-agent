# Chat widget implementation plan

Goal: an establishment enables "Chat no site" in the dashboard, pastes one script tag on its website, and the existing agent answers visitors there. WhatsApp keeps working as it does today.

```html
<script async src="https://APP_ORIGIN/widget.js" data-key="web_..."></script>
```

## Decisions

- **Isolation:** `widget.js` only creates an iframe. The iframe is served by this app, so its API calls are same-origin. Do not add CORS.
- **Domain control:** `GET /widget/:key` sends `Content-Security-Policy: frame-ancestors <allowed origins>`. This stops other sites from embedding the widget in browsers. It does not stop scripts calling the API directly, which is why usage limits are mandatory.
- **Storage:** messages reuse `gateway_events` with `connection_id` = widget key (`web_` prefix). Gateway ids start with `conn_`, so the lanes never overlap. No `ALTER TABLE`; only new `CREATE TABLE IF NOT EXISTS`.
- **Visitor:** the iframe generates 32 random bytes (hex) and stores them in `localStorage`, falling back to memory when storage throws. It sends them in the `X-Widget-Visitor` header, never in a URL. `sender` stores only the SHA-256 digest. "Nova conversa" rotates the token.
- **Delivery:** saving the reply is the delivery. The client polls only while a message is pending, so an idle database is never polled.
- **Scope:** text only. No attachments, streaming, human handoff or key rotation.

## Phase 1: shared agent core

1. **Timezone** (`calendar.service.ts`, `ai.service.ts`, `config/env.ts`, `env.example`, `render.yaml`)
   - Add `BUSINESS_TIMEZONE`, validated as an IANA zone, default `America/Sao_Paulo`. Replace every hardcoded `America/New_York`.
   - Convert wall-clock date and time in that zone to an instant, independent of the server's zone and DST safe. No new dependency.
   - Pass the zone to all `toLocaleDateString`/`toLocaleTimeString` calls for appointments. Compute "today", weekday and current time in the prompts in that zone. A date-only string must not render as the previous day.
2. **Agent bounds** (`ai.service.ts`)
   - Allow at most 5 tool rounds per incoming message, then make a final call that cannot use tools.
   - Send only recent history (about 40 messages). Never separate an assistant `tool_calls` message from its `tool` result; start the window at a user message.
   - Remove customer data from the `Extracted appointment info` info-level log.
3. **Memory** (`conversation.service.ts`, `storage.ts`)
   - When a conversation has no in-memory messages, load up to 20 answered exchanges from the last 24 hours for the same tenant, connection and sender, in order, excluding the current event. Applies to gateway and web.
4. **Shared reply generation**
   - Extract the conversation + AI + length validation code from `gateway-messages.ts` for both lanes. Keep the WhatsApp state machine unchanged: `pending → processing → ready → done`, `uncertain`, retries and idempotency.
5. **Bookings from the web**
   - Mark the conversation channel as `web`. For web, create the event with no attendees and `sendUpdates: 'none'`; put the supplied email in the description. WhatsApp behaviour is unchanged.

## Phase 2: web channel API

1. **Table** `widgets`: `id` (public key: `web_` + 32 random hex), `tenant_id` unique with FK, `enabled`, `domains` (JSON), `title`, `greeting`, `color`. Must work on SQLite and PostgreSQL.
2. **Dashboard routes** `GET` and `PUT /api/integrations/widget`, behind the existing session and `X-Establishment-Id` guards. Create the row on first save.
   - Validate: title 1–60, greeting 1–300, color `#rrggbb`, up to 10 domains, at least one domain when enabled.
   - Normalize each domain with the URL parser to an origin. Require https, except `localhost`/`127.0.0.1` over http with optional port. Reject credentials, paths, wildcards and anything that could inject into CSP.
   - Return `status` (`connected`, `disconnected`, or `unconfigured` without OpenAI), key and settings.
3. **Public routes** (must not depend on the dashboard session)
   - `GET /widget/:key`: built `widget.html` with the CSP, `Referrer-Policy: no-referrer`, `Cache-Control: no-store`. 404 for unknown or disabled keys. Direct `/widget.html` returns 404. Register before `express.static`.
   - `GET /api/widget/:key/config`: title, greeting and color only.
   - `POST /api/widget/:key/messages`: JSON only (415 otherwise), `{ id: uuid, text }`, trimmed, 1–2000 characters. Returns 202. Retrying the same id and text is idempotent; the same id with different text or from another visitor returns 409 without details.
   - `GET /api/widget/:key/messages`: the latest 50 for this visitor, oldest first, with `id`, `text`, `reply` and `status` (`pending`, `answered`, `failed`). Never expose tenant ids, digests or internal states.
   - 503 when OpenAI is not configured.
4. **Worker lane** (`services/web-messages.ts`)
   - Runs whenever OpenAI is configured, even without the WhatsApp gateway. The gateway queries must exclude `web_` rows and the web queries must include only them. Use `substr`, not `LIKE` (underscore is a wildcard).
   - Up to 4 conversations concurrently, one message at a time per conversation, with an atomic claim. Wake on POST; no polling when idle.
   - Recheck that the widget is enabled before calling the AI. Fail pending messages older than 10 minutes.
   - Success: save the reply and mark `done` in one update. AI failure: mark `failed` so the conversation is not blocked; do not retry automatically, because a booking may already exist. Keep the in-memory context so a visitor retry sees any completed booking.
   - On startup, web rows left `processing` become `failed`. Gateway rows still become `uncertain`.
5. **Limits** (429 with `Retry-After`)
   - 10 messages/minute per visitor, 30/minute per IP, 120 reads/minute per IP, 3 unanswered messages per visitor, and `WIDGET_DAILY_LIMIT` messages per establishment in a rolling 24 hours (default 500, counted in the database).
   - Bound the in-memory maps. Do not count an idempotent retry against the daily limit.
   - Add `TRUST_PROXY_HOPS` (default 0) and set Express `trust proxy` from it. Set 1 in `render.yaml` and document that the operator must verify `req.ip` after deploying.

## Phase 3: widget client

1. `apps/web/public/widget.js`: dependency-free, small, valid without a build step. Read `document.currentScript` synchronously, validate the key, ignore a second load. Create the iframe hidden and show it only after a `ready` message, so an unauthorized or disabled site shows nothing. Accept messages only when both `event.source` and `event.origin` match. Resize between launcher and panel; use the full viewport on small screens.
2. `apps/web/widget.html` and `src/widget/`: second Vite entry in React with its own stylesheet. The iframe renders both the launcher and the panel, with a transparent page background.
3. Behaviour: greeting, history on load, optimistic send, typing indicator, "Tentar novamente" for failures, "Nova conversa", clear messages for 429 and offline. Reuse the same message id for a network retry; use a new id after a failed answer. Back off while polling and stop when nothing is pending.
4. Render messages as text, never HTML. Portuguese copy with correct accents.
5. Accessibility: labelled controls, `role="log"` with polite announcements, visible focus, Escape closes and focus returns to the launcher, Enter sends and Shift+Enter breaks the line, reduced motion respected, readable text on any chosen color.
6. In Vite dev, serve `widget.html` for `/widget/web_...` without breaking `/widget.js`.

## Phase 4: dashboard and documentation

1. Third integration card, "Chat no site", in the existing visual style, with a dialog for enablement, domains, title, greeting and color, plus the snippet with a copy button. Update "de 2 conectadas" to 3. Clear widget state on logout and account change. Put new UI in its own component file.
2. `docs/chat-widget.md`: setup, embedding, limits, privacy (messages are stored), troubleshooting, and that a host site with its own CSP must allow the app in `script-src` and `frame-src`. Link it from the README and update `env.example`.

## Tests

- Existing tests keep passing without weakened assertions.
- Timezone: 10:00 São Paulo is stored as 13:00Z with the server in UTC and in another zone; include a DST zone.
- Agent: tool rounds stop at the bound; history trimming keeps tool pairs intact.
- Memory: rehydration order, 24-hour limit, and isolation by tenant, connection and sender.
- Web bookings send no invitations; WhatsApp bookings still do.
- Dashboard: session required, two owners isolated, domain validation including CSP injection attempts.
- Public API: CSP header, disabled and unknown keys, idempotency, conflict, visitor isolation, each limit.
- Worker: works without the gateway, lanes do not take each other's rows, a slow conversation does not block another, failure does not block the next message, restart recovery.
- Client: polling stops when nothing is pending, retry id rules, loader rejects foreign messages.

## Definition of done

`npm test` and `npm run build` pass. The widget loads on a page from a different origin that is allowed, does not appear on one that is not, and shows an answer produced by the worker.
