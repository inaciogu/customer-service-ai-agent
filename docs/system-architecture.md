# AI Customer Service Agent - System Architecture

This document provides a comprehensive overview of the AI Customer Service Agent's architecture, components, and how they interact to deliver a seamless customer experience.

## System Overview

The AI Customer Service Agent is designed to handle customer inquiries through WhatsApp, leveraging artificial intelligence to understand and respond to customer requests, schedule appointments using Google Calendar, and access knowledge about the business to provide accurate information.

## Core Components

### 1. Communication Layer

**WhatsApp Service**: Acts as the primary communication interface between customers and the AI agent.
- Handles sending and receiving messages via the WhatsApp Business API
- Supports rich message formats including text, buttons, and interactive lists
- Provides message parsing and processing capabilities

### 2. Intelligence Layer

**AI Service**: The "brain" of the system, providing natural language understanding and response generation.
- Utilizes OpenAI's GPT models for natural language processing
- Maintains conversation context for coherent interactions
- Detects customer intents to provide appropriate responses
- Retrieves relevant knowledge to answer customer inquiries
- Can invoke specific functions like appointment scheduling through function calling

### 3. Knowledge Management

**Knowledge Service**: Stores and retrieves business-specific information.
- Uses vector embeddings for semantic search capabilities
- Stores information in a structured format with metadata
- Supports various knowledge types (products, services, policies, FAQs, etc.)
- Provides API endpoints for knowledge management

### 4. Appointment Scheduling

**Calendar Service**: Manages appointment scheduling and availability.
- Integrates with Google Calendar API
- Checks appointment availability
- Creates and manages calendar events
- Handles time slots and duration

### 5. Context Management

**Conversation Service**: Maintains conversation state and history.
- Stores message history for context preservation
- Tracks conversation metadata
- Manages user-specific information

### 6. Processing Layer

**Message Processor Service**: Orchestrates the overall message flow.
- Receives webhook events from WhatsApp
- Coordinates between services
- Handles the message processing pipeline
- Formats and sends responses back to customers

## Data Flow

1. **Message Reception**:
   - Customer sends a message via WhatsApp
   - WhatsApp Business API forwards the message to our webhook
   - The webhook controller processes the incoming message

2. **Message Processing**:
   - Message Processor extracts the message content
   - Conversation Service adds the message to the user's conversation history
   - AI Service processes the message with contextual information

3. **Knowledge Retrieval** (when applicable):
   - AI Service queries the Knowledge Service for relevant information
   - Knowledge Service performs semantic search using vector embeddings
   - Relevant information is incorporated into the AI's context

4. **Appointment Scheduling** (when applicable):
   - AI Service detects appointment scheduling intent
   - Calendar Service checks availability
   - Calendar Service creates appointments
   - Confirmation is sent to the customer

5. **Response Generation**:
   - AI Service generates a natural language response
   - Message Processor formats the response for WhatsApp
   - WhatsApp Service sends the response to the customer

## Service Architecture Diagram

```mermaid
classDiagram
    class AIService {
        -openai: OpenAI
        -systemPrompt: string
        -functionDefinitions: AIFunctionDefinition[]
        +processMessage(context: ConversationContext): Promise~AIResponse~
        -findRelevantKnowledge(query: string): Promise~string~
        -handleKnowledgeSearch(args: object): Promise~object~
        -detectIntent(message: string): CustomerIntent
        +extractCalendarEventRequest(args: object): CalendarEventRequest
    }
    
    class WhatsAppService {
        -apiUrl: string
        -token: string
        -phoneNumberId: string
        +sendTextMessage(to: string, text: string): Promise~object~
        +sendListMessage(to: string, header: string, body: string, button: string, sections: array): Promise~object~
        +sendButtonMessage(to: string, body: string, buttons: array): Promise~object~
        +markMessageAsRead(messageId: string): Promise~object~
        +processIncomingMessage(message: object): object
    }
    
    class CalendarService {
        -calendar: Calendar
        -calendarId: string
        -auth: OAuth2Client
        +setCredentials(tokens: object): void
        +createEvent(event: CalendarEvent): Promise~object~
        +checkAvailability(date: string, startTime: string, endTime: string): Promise~boolean~
        +getAvailableTimeSlots(date: string, duration: number): Promise~array~
        +scheduleAppointment(request: CalendarEventRequest): Promise~object~
    }
    
    class KnowledgeService {
        -pinecone: Pinecone
        -openai: OpenAI
        -index: PineconeIndex
        -generateEmbedding(text: string): Promise~number[]~
        +addDocument(document: KnowledgeDocument): Promise~string~
        +updateDocument(id: string, document: object): Promise~boolean~
        +deleteDocument(id: string): Promise~boolean~
        +query(query: string, options: object): Promise~array~
        +getDocument(id: string): Promise~KnowledgeDocument~
        +getDocumentsByType(type: KnowledgeType): Promise~array~
    }
    
    class ConversationService {
        -conversations: Map
        +getOrCreateConversation(userId: string): ConversationContext
        +updateConversation(userId: string, message: Message): void
        +clearConversation(userId: string): void
    }
    
    class MessageProcessorService {
        +processMessages(data: WhatsAppWebhookMessageData): Promise~void~
        -processMessage(message: object): Promise~void~
        -handleAIResponse(from: string, aiResponse: AIResponse): Promise~void~
    }
    
    AIService --> KnowledgeService : uses
    MessageProcessorService --> AIService : uses
    MessageProcessorService --> WhatsAppService : uses
    MessageProcessorService --> ConversationService : uses
    AIService --> CalendarService : uses
```

## API Endpoints

### Webhook Endpoints
- `GET /api/webhook`: Verification endpoint for WhatsApp Business API
- `POST /api/webhook`: Webhook for receiving WhatsApp messages

### Knowledge Base Endpoints
- `POST /api/knowledge/documents`: Add a new document
- `GET /api/knowledge/documents/:id`: Get a document by ID
- `PUT /api/knowledge/documents/:id`: Update a document
- `DELETE /api/knowledge/documents/:id`: Delete a document
- `GET /api/knowledge/search`: Search the knowledge base
- `GET /api/knowledge/types/:type`: Get all documents of a specific type

### Test Endpoints
- `GET /api/health`: Health check endpoint
- `POST /api/test/ai`: Test the AI response generation

## Security Considerations

1. **API Authentication**: Knowledge base endpoints use the authenticated owner session and isolate data by establishment
2. **Environment Variables**: Sensitive configuration is stored in environment variables
3. **Error Handling**: Robust error handling to prevent information leakage
4. **Input Validation**: Validation of all user inputs to prevent injection attacks

## Scalability

The system is designed with scalability in mind:

1. **Stateless Services**: Services are designed to be stateless for horizontal scaling
2. **Modular Architecture**: Components can be scaled independently based on load
3. **Asynchronous Processing**: Non-blocking I/O for efficient resource utilization
4. **External Data Stores**: Vector database and conversation state can be scaled separately

## Future Enhancements

1. **Multi-language Support**: Extending language capabilities beyond English
2. **Voice Message Processing**: Adding support for voice messages through speech-to-text
3. **Advanced Analytics**: Implementing analytics to track customer satisfaction and agent performance
4. **Proactive Notifications**: Sending proactive messages for appointment reminders and updates
5. **Multi-channel Support**: Extending beyond WhatsApp to other messaging platforms

## Conclusion

The AI Customer Service Agent provides a powerful, extensible platform for businesses to automate customer interactions while maintaining a personalized experience. The modular architecture allows for easy maintenance and future enhancements as business needs evolve. 