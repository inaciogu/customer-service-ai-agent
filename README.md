# AI Customer Service Agent

A powerful WhatsApp-based AI customer service agent with Google Calendar integration and knowledge base capabilities.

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

1. Clone the repository
2. Install dependencies: `npm install`
3. Create a `.env` file based on `.env.example`
4. Run the development server: `npm run dev`

## Environment Variables

See `.env.example` for required environment variables.

## API Endpoints

### WhatsApp Webhook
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

## Development

- `npm run dev`: Start the development server
- `npm run build`: Build the project
- `npm start`: Start the production server
- `npm test`: Run tests

## License

MIT

## Contributors

- Your Name <your.email@example.com> 