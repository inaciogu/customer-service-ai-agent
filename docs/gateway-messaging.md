# WhatsApp text messaging

## Enable the integration

1. Deploy the gateway with its latest migration. Ensure the Meta application subscribes to `messages` as well as `account_update`. Keep Meta's callback at the gateway's `/webhooks/meta`.
2. Set `OPENAI_API_KEY`, `WHATSAPP_GATEWAY_URL` and `WHATSAPP_GATEWAY_API_KEY` on the agent. Generate a separate signing secret with `openssl rand -hex 32` and set `WHATSAPP_GATEWAY_WEBHOOK_SECRET`. Keep these values on the server. Use HTTPS for both public services.
3. Set `SYSTEM_WEBHOOKS` on the gateway. Match the product ID used in `SYSTEM_API_KEYS`, for example `{"agent":{"url":"https://agent.example.org/api/webhooks/gateway","secret":"<same signing secret>"}}`. Deploy the agent before enabling forwarding. A disabled receiver returns 503. Keep the legacy direct webhook disabled for gateway numbers.
4. Each owner connects their existing WhatsApp Business number via Embedded Signup. No per-tenant environment variables are needed. Run one API process. The free Render plan can suspend idle services. Cold starts can delay the first event and trigger retries. The worker drains pending events on startup and schedules retries without polling an idle database.

## Routing

Meta sends a signed batch. The gateway checks each entry's WABA and destination phone number ID together, then records the active product, establishment, connection and inbound message. Only text from contacts is processed. Status events and Business app echoes do not trigger replies.

The API authenticates the exact body with HMAC-SHA256, checks the five-minute timestamp tolerance and verifies the encrypted connection mapping. A 202 indicates a durable database queue entry. The worker verifies the gateway's current owner, authorization time and status before calling the agent. The conversation key includes the establishment, connection and sender. The owner session, instructions, documents and calendar are independent of the sender's number.

The worker persists the generated reply before sending. The gateway requires the original event ID, connection, establishment, sender and WhatsApp message ID. It rechecks ownership before posting through the original number with the inbound message as context. Replies expire after 24 hours. Provider acceptance is distinct from delivery to the device.

## Operations

The agent retries transient failures up to ten attempts with the original reply and idempotency key. A crash during model execution can leave calendar side effects. Such events and ambiguous sends are marked `uncertain` and hold later messages in that conversation. Inspect both stores using the event ID. Check calendar actions and the actual WhatsApp conversation before resolving an uncertain row as `done` or `failed`. Do not reset a reservation or replay the model blindly. No automated recovery can prove delivery after an ambiguous provider timeout.

```sql
-- Agent database
SELECT id, tenant_id, connection_id, status, attempts FROM gateway_events
WHERE status NOT IN ('done','failed');

-- Gateway PostgreSQL
SELECT i.id, i.connection_id, i.attempts, i.delivered_at, r.status, r.meta_id
FROM gateway_inbound i LEFT JOIN gateway_replies r ON r.event_id = i.id
WHERE i.delivered_at IS NULL OR r.status IN ('processing','unknown','failed');
```

Message content, sender identifiers and generated replies persist in database storage. Restrict database access, protect backups and define retention for these records. Monitor failed events and queue age. Keep deduplication records long enough for webhook redeliveries.

## Acceptance test

Use two establishments with distinct instructions and numbers. Send a different text from the same contact to each number. Verify each response comes from the original business, references the corresponding message and uses only that establishment's information. Repeat the webhook payload and verify the provider receives no second send. Revoke a connection and check that further events for that number cannot reach another establishment.
