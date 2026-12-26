# AI Customer Service Agent

A powerful WhatsApp-based AI customer service agent with Google Calendar integration and knowledge base capabilities.

## Connection dashboard

The npm workspaces are `apps/api` (Express) and `apps/web` (React). The dashboard manages Google Calendar and WhatsApp Business Coexistence for multiple establishments, each with its own owner account, instructions and knowledge base. See the [implementation plan, provider setup and pilot checklist](docs/connections.md).

## Features

- **WhatsApp Integration:** Seamless communication with customers via WhatsApp Business API
- **AI-Powered Responses:** Natural language understanding using OpenAI's GPT models
- **Calendar Scheduling:** Appointment booking and management via Google Calendar
- **Knowledge Base:** Vector database for storing and retrieving business information
- **Contextual Awareness:** Maintains conversation context between messages

## Architecture

The system is built with a modular architecture:

- **Core Services:**
  - WhatsApp Service: Handles messaging through WhatsApp Business API
  - AI Service: Processes messages and generates responses using OpenAI
  - Calendar Service: Manages appointments and scheduling
  - Knowledge Service: Stores and retrieves business information
  - Conversation Service: Maintains context between messages

- **API Endpoints:**
  - Webhook: Processes incoming WhatsApp messages
  - Knowledge Base: Manages knowledge documents
  - Test API: For testing AI responses directly

## Setup

1. Use Node.js 22.13 or newer and clone the repository
2. Install dependencies: `npm ci`
3. Copy `env.example` to `.env` at the root. Configure the providers you want to use.
4. Run `npm run dev` and open [the dashboard](http://localhost:5173). Select **Criar conta** to register an establishment with an email address and password.
5. For a single-server build, run `npm run build` followed by `npm start`. Express serves both the dashboard and API on port 3000 by default.

## Render deployment

Use the root `render.yaml` with a dedicated Neon PostgreSQL database. Set `DATABASE_URL` to its TLS connection string, and provide a stable 64-character hexadecimal `INTEGRATION_ENCRYPTION_KEY`. The app initializes the tables before serving traffic. Render Free has ephemeral local storage, so the app refuses to start there without PostgreSQL. See [messaging setup](docs/gateway-messaging.md) for the remaining secrets. Run the API tests against a fresh disposable database by setting `TEST_DATABASE_URL`. Tests ignore `DATABASE_URL`.

## Environment Variables

See `env.example` for required environment variables.

## API Endpoints

### Establishment management
- `POST /api/register` creates an owner and establishment. `GET /api/session` returns the current identity.
- `PUT /api/establishment` updates the name and assistant instructions.
- `GET /api/documents`, `POST /api/documents` and `DELETE /api/documents/:id` manage local knowledge.
- Use a session cookie and send `X-Establishment-Id` from the current session on scoped writes, with `Content-Type: application/json`. This includes integration, vector knowledge and test API writes.

### Connections
- `GET /api/session`, `POST /api/session`, `DELETE /api/session` manage the dashboard session.
- `GET /api/integrations/{google|whatsapp}` reads connection status.
- `POST /api/integrations/google/start` replaces the public calendar auth redirect. Google returns to `GET /api/auth/google/callback`.
- `POST /api/integrations/whatsapp/start` and `POST /api/integrations/whatsapp/complete` use the external gateway.

### Gateway messaging

The gateway delivers signed text events to `POST /api/webhooks/gateway`. The assistant replies through the original WhatsApp Business connection. See [setup, routing and recovery](docs/gateway-messaging.md).

### Direct WhatsApp Webhook
- `GET /api/webhook`: Verification endpoint for WhatsApp Business API
- `POST /api/webhook`: Receives messages from WhatsApp

### Knowledge Base
- `POST /api/knowledge/documents`: Add a new document
- `GET /api/knowledge/documents/:id`: Get a document by ID
- `PUT /api/knowledge/documents/:id`: Update an existing document
- `DELETE /api/knowledge/documents/:id`: Delete a document
- `GET /api/knowledge/search`: Search the knowledge base
- `GET /api/knowledge/types/:type`: Get all documents of a specific type

### Test Endpoints
- `GET /api/health`: Health check endpoint
- `POST /api/test/ai`: Test AI responses directly

## Documentation

See the `docs` directory for more detailed documentation:

- [Knowledge Base](docs/knowledge-base.md): Information about the knowledge base feature
- [Website chat widget](docs/chat-widget.md): Setup, embedding, limits, privacy and troubleshooting

## Development

- `npm run dev`: Start the development server
- `npm run build`: Build the project
- `npm start`: Start the production server
- `npm test`: Run tests

## License

MIT

## Contributors

- Your Name <your.email@example.com>
