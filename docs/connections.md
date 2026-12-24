# Multi-tenant connection dashboard

## Account model

One Express API and a shared database serve multiple establishments. Registration creates an owner account and one establishment with a server-generated UUID. Each email owns one establishment. Sign in with email and password. The connected Google account can use a different email. Inviting staff, verifying the login email and resetting passwords are outside this version.

The API hashes passwords with scrypt and stores a digest of each eight-hour session cookie. On each scoped request, the API resolves the establishment from the session. The dashboard also sends `X-Establishment-Id` so that an old tab cannot update the new owner's account after a login change. That header never grants access. Logout invalidates the current session and leaves the provider grants in place.

## Setup

1. Use Node.js 22.13+ and run `npm ci` from the repository root. Copy `env.example` to `.env`. The dashboard works without external credentials. Each integration remains disabled until configured.
2. Run `npm run dev` and open `http://localhost:5173`. Vite proxies `/api` to port 3000. Choose **Criar conta**, enter the establishment name, email and a password of 12 to 128 characters.
3. Configure the provider credentials below and restart the API. For a production build use `npm run build` and `npm start`. Keep the dashboard and API on the same origin.

### Google Calendar

Enable the Calendar API and configure a web OAuth client. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `GOOGLE_REDIRECT_URL`. Register the exact redirect URL in Google Cloud. Use `http://localhost:5173/api/auth/google/callback` for Vite or `http://localhost:3000/api/auth/google/callback` for local Express hosting. Use the dashboard's HTTPS origin with the same path in production.

The server requests account selection and consent, offline access, email identity, event access and free/busy access. It checks the one-time state against the owner session, exchanges the code with PKCE and obtains the verified account email before replacing the grant. The agent uses that account's primary calendar. The status reflects saved credentials and revocation is detected on a rejected refresh. See [Google web server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server).

### WhatsApp Business Coexistence

Set `WHATSAPP_GATEWAY_URL` to the gateway origin without `/v1` and `WHATSAPP_GATEWAY_API_KEY` to the product's entry in the gateway's `SYSTEM_API_KEYS`. Use HTTPS for deployed services. Configure the dashboard domain in the shared Meta app and use a Login for Business configuration enabled for Coexistence. Meta app credentials remain in the gateway.

React opens Embedded Signup from a user click. The owner selects their business assets and existing WhatsApp Business number in Meta. The API sends the establishment UUID as `external_customer_id`, binds completion to the session and reconciles the connection with the gateway. Reconnection authorizes the original number. For incoming text and responses, configure [gateway messaging](gateway-messaging.md).

### Assistant and knowledge

Set `OPENAI_API_KEY` for the assistant. The authenticated AI test route is disabled in production. The agent uses the establishment's instructions, local documents, conversations and Google account. The dashboard edits database documents with lexical retrieval. Optional Pinecone search and CRUD use `PINECONE_API_KEY`, `PINECONE_INDEX` and the namespace `tenant-<establishment UUID>`.

Legacy direct messaging requires `LEGACY_TENANT_ID`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` in addition to OpenAI. Only signed Meta events for that phone are processed for the configured establishment. Leave these unset for a gateway-only setup.

## Deployment and existing installations

Use one API process and HTTPS with `NODE_ENV=production`. On Render set `DATABASE_URL` to a separate Neon PostgreSQL database using TLS. The API initializes the schema in a transaction before listening. Without a database URL, development uses SQLite at `DATA_DIRECTORY` (default `.data`). Existing SQLite data is not imported into PostgreSQL automatically. The database stores accounts, instructions, local documents, sessions and encrypted provider records. Google tokens and gateway references use AES-256-GCM with the establishment and provider bound to each record. Production requires a stable `INTEGRATION_ENCRYPTION_KEY` generated with `openssl rand -hex 32`. Store it outside the database and back it up separately. Development creates a local key when none is provided. Protect the whole data directory, including database backups. Use a SQLite-aware backup for the WAL database. In-memory conversations and pending Google authorization attempts reset on restart.

Existing single-installation credentials in `tokens.json` and `.connections/` have no trustworthy owner mapping and are ignored. Register the intended owner and reauthorize the providers. If a number is already bound to a different external customer in the gateway, reconcile ownership there before onboarding it under its new UUID. Reindex old unscoped Pinecone documents in the correct tenant namespace after verifying ownership.

Registration is open. Before public rollout, restrict access to the pilot audience or implement verified registration, account recovery and per-account usage limits for paid AI calls. The built-in login limit uses the immediate peer IP. Configure rate limiting at the ingress when using a reverse proxy.

## Acceptance checks

1. Register two owners. Add a document and instructions for one and confirm they are absent from the other. Try saving from the old tab after switching accounts.
2. Cancel Google consent and retry. Choose a Google account, verify the email shown and check availability. Reconnect with a different account and confirm the second establishment remains unchanged.
3. Cancel and retry Embedded Signup. Confirm the displayed number and active gateway connection. Verify continued use of the same number in the mobile app.
4. Restart the API, verify saved connections, then sign out and confirm integration reads are denied.
