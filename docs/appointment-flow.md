# Appointment Flow

This document describes the appointment scheduling flow implemented in the AI customer service system.

## Overview

Both Chat Completions calls default to `gpt-6-luna` with reasoning disabled. Set `OPENAI_MODEL` and `OPENAI_EXTRACTION_MODEL` independently. The extraction call uses a strict JSON schema and omits null fields from the internal result.

The system is designed to efficiently process appointment requests, using a specialized LLM to extract important information from user messages and providing appropriate contextual responses.

## Main Components

1. **Specialized LLM for Extraction**: A specialized language model (OPENAI_EXTRACTION_MODEL) is used to extract relevant information from user messages, such as:
   - Customer name
   - Phone number
   - Customer email
   - Type of service desired
   - Preferred date
   - Preferred time
   - Additional notes
   - Message language

2. **Context Enrichment**: The extracted information is added to the conversation context, allowing the main AI (OPENAI_MODEL) to generate more relevant and personalized responses.

3. **Enriched Function Calls**: Function calls are enriched with the extracted information, ensuring that even when the model doesn't explicitly identify all details, the system can fill in the gaps.

4. **Multilingual Contextual Responses**: The system detects the user's language and adapts responses to match that language, as well as formatting dates and times according to local conventions.

## Process Flow

```mermaid
sequenceDiagram
    participant U as User
    participant AI1 as Main AI (OPENAI_MODEL)
    participant AI2 as Specialized AI (OPENAI_EXTRACTION_MODEL)
    participant CA as Calendar Service
    participant KS as Knowledge Service

    U->>AI1: Requests appointment
    AI1->>AI2: Sends message for information extraction
    AI2->>AI1: Returns structured information (JSON)
    AI1->>AI1: Adds information to context
    AI1->>AI1: Decides to call check_availability function
    AI1->>CA: Checks availability (with enriched information)
    CA->>AI1: Returns available time slots
    AI1->>AI1: Adds results to conversation context
    AI1->>U: Generates response with time options (in user's language)
    U->>AI1: Selects time slot
    AI1->>AI2: Sends new message for extraction
    AI2->>AI1: Returns updated information
    AI1->>AI1: Decides to call schedule_appointment function
    AI1->>CA: Schedules appointment (with enriched information)
    CA->>AI1: Confirms scheduling
    AI1->>AI1: Adds confirmation to context
    AI1->>U: Generates response with appointment details (in user's language)
```

## Implemented Improvements

1. **Extraction with Specialized AI**: We implemented a specialized LLM (OPENAI_EXTRACTION_MODEL) to extract appointment information, offering:
   - Greater accuracy in entity identification
   - Ability to understand complex temporal expressions
   - Automatic language detection
   - Structured return in JSON format

2. **Relative Date Processing**: The system:
   - Provides current date and time as reference for the LLM
   - Interprets relative temporal expressions
   - Automatically converts to YYYY-MM-DD format
   - Validates and corrects invalid date formats

3. **Multilingual Processing**: The system:
   - Automatically detects the user's language
   - Adapts responses to match the detected language
   - Formats dates and times according to local conventions

4. **Context Enrichment**: Extracted information is added to the conversation context, allowing the AI to:
   - Personalize responses with the customer's name
   - Offer suggestions relevant to the service type
   - Adapt communication to the user's language

## Technical Details

1. **English Prompts**: All system prompts are written in English, including prompts for the LLM specialized in information extraction.

2. **Language Detection**: The specialized LLM automatically detects the language used by the user and includes this information in the extracted data.

3. **Response in User's Language**: The main LLM (OPENAI_MODEL) uses the language information to generate responses in the same language used by the user.

4. **Prompt Roles**: 
   - The specialized LLM receives two prompts with "system" role:
     - A prompt defining its role as a specialized extraction assistant
     - A prompt with specific instructions about what information to extract

5. **Temporal Reference**: 
   - The system provides the current date and time as reference for the LLM
   - Includes the day of the week to facilitate interpretation of expressions like "next Monday"
   - Allows the LLM to correctly convert relative temporal expressions to absolute dates

6. **Data Validation**:
   - Verifies if extracted dates are in YYYY-MM-DD format
   - Tries to convert invalid formats to the correct format
   - Logs warnings when formatting problems are encountered

7. **Booking Rules**:
   - The customer must choose both the date and the time. Without them nothing is created and the assistant asks
   - A start time without an end uses the service duration, or 60 minutes
   - The calendar is checked again right before the event is created. A taken time is refused and the assistant offers others. Bookings of one establishment run one at a time, which relies on a single API process
   - WhatsApp bookings invite the customer only when they gave an email. Website bookings never send invitations

## Interaction Example (Portuguese)

**User**: "Gostaria de agendar um clareamento na próxima terça pela manhã. Me chamo Gustavo, meu telefone é 48996887736"

**System**: 
```
Olá Gustavo! Estou verificando a disponibilidade para clareamento dental na terça-feira, 31 de outubro.

Encontrei os seguintes horários disponíveis pela manhã:
1. 09:00 - 10:30
2. 11:00 - 12:30

Qual desses horários seria melhor para você?
```

**User**: "O primeiro horário"

**System**: 
```
Perfeito, Gustavo! Agendei seu clareamento dental para terça-feira, 31 de outubro das 09:00 às 10:30.

Seu agendamento está confirmado. Lembre-se de chegar com 10 minutos de antecedência. Caso precise remarcar ou cancelar, por favor nos avise com pelo menos 24 horas de antecedência.

Posso ajudar com mais alguma coisa?
```

## Interaction Example (English)

**User**: "I'd like to schedule a teeth whitening for next Tuesday morning. My name is John, my phone is 48996887736"

**System**: 
```
Hello John! I'm checking availability for teeth whitening on Tuesday, October 31.

I found the following available slots in the morning:
1. 9:00 AM - 10:30 AM
2. 11:00 AM - 12:30 PM

Which of these times would work best for you?
```

**User**: "The first slot please"

**System**: 
```
Perfect, John! I've scheduled your teeth whitening appointment for Tuesday, October 31 from 9:00 AM to 10:30 AM.

Your appointment is confirmed. Please remember to arrive 10 minutes early. If you need to reschedule or cancel, please let us know at least 24 hours in advance.

Is there anything else I can help you with?
``` 