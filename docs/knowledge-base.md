# Knowledge Base Feature

This document describes the Knowledge Base feature of our AI Customer Service Agent. The Knowledge Base enables the agent to answer customer questions using pre-defined information about the business, its products, services, policies, and more.

## Overview

The Knowledge Base uses vector embeddings stored in Pinecone to perform semantic search on business information. When a customer asks a question, the system searches for relevant information in the knowledge base and provides contextually appropriate answers.

## Architecture

The Knowledge Base consists of the following components:

1. **KnowledgeService**: Core service for managing knowledge documents
   - Adds, updates, deletes documents
   - Generates embeddings using OpenAI
   - Performs vector search using Pinecone
   - Retrieves relevant information for customer queries

2. **API Endpoints**: REST API for managing knowledge documents
   - CRUD operations for knowledge documents
   - Search functionality
   - Type-based document retrieval

3. **AI Integration**: Enhances AI responses with knowledge base information
   - Automatically includes relevant knowledge in AI context
   - Provides tools for the AI to search the knowledge base directly
   - Formats information for easy consumption by the AI model

## Data Structure

Knowledge documents are structured as follows:

```typescript
interface KnowledgeDocument {
  id?: string;           // Unique identifier (generated if not provided)
  title: string;         // Document title
  content: string;       // Document content
  type: KnowledgeType;   // Document type (e.g., PRODUCT, FAQ, POLICY)
  metadata?: Record<string, any>; // Optional metadata for additional context
}
```

Document types include:
- PRODUCT: Product information
- SERVICE: Service details
- FAQ: Frequently asked questions
- POLICY: Business policies
- PROCEDURE: Internal procedures
- GENERAL: General business information

## API Endpoints

The Knowledge Base exposes the following RESTful API endpoints:

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST   | /api/knowledge/documents | Add a new document |
| GET    | /api/knowledge/documents/:id | Get a document by ID |
| PUT    | /api/knowledge/documents/:id | Update an existing document |
| DELETE | /api/knowledge/documents/:id | Delete a document |
| GET    | /api/knowledge/search | Search the knowledge base |
| GET    | /api/knowledge/types/:type | Get all documents of a specific type |

The dashboard manages local documents at `/api/documents`. These are searched by matching words within the current establishment. This guide covers the optional Pinecone API, which uses a separate namespace per establishment. All endpoints require an authenticated session. Supply the current establishment ID on writes to reject requests from a stale tab.

## Flow Diagram

```mermaid
sequenceDiagram
    participant Customer
    participant WhatsApp
    participant AI
    participant Knowledge
    participant Pinecone

    Customer->>WhatsApp: Asks a question
    WhatsApp->>AI: Forwards message
    AI->>Knowledge: Searches for relevant info
    Knowledge->>Pinecone: Vector search query
    Pinecone-->>Knowledge: Returns relevant documents
    Knowledge-->>AI: Provides context from documents
    AI-->>WhatsApp: Responds with informed answer
    WhatsApp-->>Customer: Delivers response
```

## Implementation Details

### Vector Database Integration

The system uses Pinecone as a vector database with the following configuration:
- Each document is converted to embeddings using OpenAI's embedding model
- Documents are stored with their embedding, metadata, and content
- Searches use cosine similarity to find semantically relevant content
- Results are filtered by score threshold and document type if specified

### AI Integration

The AI service leverages the knowledge base in two ways:

1. **Automatic Context Enhancement**: For each user query, the system automatically searches the knowledge base and includes relevant information in the AI system prompt.

2. **Function Calling**: The AI model can explicitly search the knowledge base through a function call when it needs specific information.

## Usage Examples

### Adding a Document

```bash
curl -X POST http://localhost:3000/api/knowledge/documents \
  -H "Content-Type: application/json" \
  -b cookies.txt -H "X-Establishment-Id: $ESTABLISHMENT_ID" \
  -d '{
    "title": "Return Policy",
    "content": "Customers can return products within 30 days of purchase with a valid receipt. Refunds are processed within 5-7 business days.",
    "type": "POLICY"
  }'
```

### Searching the Knowledge Base

```bash
curl -X GET "http://localhost:3000/api/knowledge/search?query=return%20policy&type=POLICY" \
  -b cookies.txt -H "X-Establishment-Id: $ESTABLISHMENT_ID"
```

## Best Practices

1. **Document Structure**: Keep documents focused on a single topic with clear, concise information.
2. **Content Quality**: Ensure content is accurate, up-to-date, and written clearly.
3. **Regular Updates**: Periodically review and update knowledge documents.
4. **Metadata Usage**: Use metadata to provide additional context (e.g., product categories, applicable regions).
5. **Type Organization**: Properly categorize documents by type for better filtering.

## Limitations

- The system works best with text-based information rather than complex structured data.
- Very long documents may be truncated when processed by the AI model.
- The system requires high-quality content to provide accurate responses. 