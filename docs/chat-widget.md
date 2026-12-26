# Website chat widget

The same assistant that answers on WhatsApp can answer visitors on an establishment's website.

## Setup

1. Configure `OPENAI_API_KEY`. The widget does not need the WhatsApp gateway.
2. In the dashboard, open **Chat no site** and select **Configurar**.
3. Turn on **Ativar o chat no site**, add the site addresses, and choose the title, greeting and color.
4. Save, then copy the snippet into the pages of the site, before the closing `body` tag:

```html
<script async src="https://APP_ORIGIN/widget.js" data-key="web_..."></script>
```

Each address is an origin, such as `https://www.example.com`, with at most 10. Subdomains are separate, so add `https://example.com` and `https://www.example.com` if both serve the site. Paths and wildcards are not accepted. Plain `http` is accepted only for `localhost` and `127.0.0.1`, for testing.

`BUSINESS_TIMEZONE` (default `America/Sao_Paulo`) sets the zone for opening hours, appointments and words such as "amanhã".

## How it works

`widget.js` creates an iframe served by this application, and the page at `/widget/:key` may only be framed by the listed addresses. Messages are queued in the database and answered in order within each conversation. The browser polls only while an answer is pending.

This framing rule stops other websites from embedding the widget in a browser. It does not stop a script from calling the public API with a copied key, which is why the limits below apply.

Appointments booked through the widget are created without attendees and Google sends no invitations. The visitor's email, when given, is written in the event description.

## Limits

| Limit | Value |
| --- | --- |
| Messages per visitor | 10 per minute |
| Messages per IP address | 30 per minute |
| Reads per IP address | 120 per minute |
| Unanswered messages per visitor | 3 |
| Messages per establishment | `WIDGET_DAILY_LIMIT` in a rolling 24 hours, default 500 |
| Message length | 2000 characters |

A rejected request receives `429` with `Retry-After`. The per-minute counters live in memory and reset when the server restarts. A message that waits more than 10 minutes without being processed fails.

Set `TRUST_PROXY_HOPS` to the number of reverse proxies in front of the application (`render.yaml` sets 1). After deploying, verify that `req.ip` is the visitor's address. With too low a value all visitors share one limit; with too high a value a visitor can forge the address.

## Privacy

- Messages and replies are stored in the database, together with a SHA-256 digest of an anonymous visitor token. There is no automatic deletion. Tell visitors this in the site's privacy notice.
- The token is random and kept in the browser's `localStorage`, or only in memory when storage is blocked. **Nova conversa** replaces it, which hides the earlier messages from that browser but does not delete them.
- Messages are sent to OpenAI to generate answers.

## Troubleshooting

- **Nothing appears:** check that the chat is enabled, that the page's exact origin is listed and that the key matches the snippet. The loader stays hidden for unknown, disabled or unauthorized sites. The browser console reports a `frame-ancestors` violation for an unlisted origin.
- **The host site has a Content Security Policy:** allow the application's origin in both `script-src` and `frame-src`.
- **The card shows "Indisponível":** OpenAI is not configured. The public API answers `503`.
- **"Não foi possível responder":** the answer could not be generated. It is not retried automatically, because an appointment may already have been created; the visitor can use **Tentar novamente**. Check the calendar if a booking was in progress.
- **After a restart:** messages that were being processed are marked as failed. Waiting messages are processed if they are less than 10 minutes old.
