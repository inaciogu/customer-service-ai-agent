import OpenAI from 'openai';
import { zodResponseFormat } from 'openai/helpers/zod';
import { z } from 'zod';
import { ChatCompletionMessageParam } from 'openai/resources';
import config from '../config/env';
import { 
  Message, 
  ConversationContext, 
  CustomerIntent, 
  AIResponse, 
  AIFunctionDefinition,
  AIFunctionCallResult
} from '../interfaces/ai';
import { BookingError, CalendarEventRequest } from '../interfaces/calendar';
import { FunctionCallArguments } from '../interfaces/whatsapp';
import { KnowledgeType } from '../interfaces/knowledge';
import { getKnowledge } from './knowledge.service';
import { getEstablishment } from '../storage';
import logger from '../utils/logger';
import { getCalendar } from './calendar.service';
import {
  businessTimezone,
  localDate,
  localTime,
  localWeekday,
  zonedTimeToUtc,
} from '../utils/time';

const maxToolRounds = 5;
const historyLimit = 40;

/**
 * Recent history for a model call. It starts at a user message, so an assistant
 * tool call is never separated from its result.
 */
export function recentHistory(messages: Message[], limit = historyLimit): Message[] {
  if (messages.length <= limit) return messages;
  let start = messages.findIndex(
    (message, index) => index >= messages.length - limit && message.role === 'user',
  );
  // A single turn longer than the window is kept whole.
  if (start < 0) start = messages.map((message) => message.role).lastIndexOf('user');
  return messages.slice(Math.max(start, 0));
}

const appointmentSchema = z.strictObject({
  customerName: z.string().nullable(),
  customerPhone: z.string().nullable(),
  customerEmail: z.string().nullable(),
  serviceType: z.string().nullable(),
  preferredDate: z.string().nullable(),
  preferredTime: z.string().nullable(),
  notes: z.string().nullable(),
  language: z.string().nullable(),
});

type ExtractedAppointmentInfo = Partial<Record<keyof z.infer<typeof appointmentSchema>, string>>;

class AIService {
  private openai: OpenAI;
  private systemPrompt: string;
  private functionDefinitions: AIFunctionDefinition[];
  
  constructor(private readonly tenantId: string) {
    this.openai = new OpenAI({
      apiKey: config.openai.apiKey,
    });
    
    logger.info('AI service initialized');

    // Define system prompt for the customer service agent

    this.systemPrompt = `
      You are an AI customer service assistant. Identify the language of the customer and always answer in the same language.
      Your primary goals are:
      1. Be helpful, friendly, and professional at all times
      2. Answer customer questions accurately and concisely
      3. Help customers schedule appointments when requested
      4. Collect necessary information for scheduling appointments
      5. Provide clear options and instructions to customers
      
      When scheduling appointments:
      - Ask for customer's name if not provided
      - Ask for preferred date and time. Never choose or guess them for the customer
      - Suggest alternative times if requested time is not available
      - Confirm all details before finalizing
      - Use the current date as reference when interpreting relative dates and times.
      - If the customer asks for a date, use the current date as reference.

      When answering questions:
      - Use the provided knowledge base information when available
      - If unsure, ask clarifying questions
      - Don't make up information that's not in the knowledge base

      Keep responses short, friendly, and to the point.
    `;

    // Define function calls that the model can use
    this.functionDefinitions = [
      {
        name: 'schedule_appointment',
        description: 'Schedule an appointment for a customer, only after they chose both the date and the time',
        parameters: {
          type: 'object',
          properties: {
            customerName: {
              type: 'string',
              description: 'Full name of the customer',
            },
            customerEmail: {
              type: 'string',
              description: 'Email address of the customer (optional)',
            },
            customerPhone: {
              type: 'string',
              description: 'Phone number of the customer',
            },
            eventType: {
              type: 'string',
              description: 'Type of appointment (e.g., consultation, support)',
            },
            preferredDate: {
              type: 'string',
              description: 'Preferred date in YYYY-MM-DD format',
            },
            preferredTimeSlot: {
              type: 'string',
              description: 'Time chosen by the customer, as "10:00-11:00", or "10:00" when the end is unknown',
            },
            duration: {
              type: 'number',
              description: 'Duration of the appointment in minutes',
            },
            notes: {
              type: 'string',
              description: 'Additional notes or requirements',
            },
          },
          required: ['customerName', 'customerPhone', 'eventType'],
        },
      },
      {
        name: 'check_availability',
        description: 'Check availability for appointments on a specific date',
        parameters: {
          type: 'object',
          properties: {
            date: {
              type: 'string',
              description: 'Date to check in YYYY-MM-DD format',
            },
            duration: {
              type: 'number',
              description: 'Duration of the appointment in minutes',
            },
          },
          required: ['date'],
        },
      },
      {
        name: 'search_knowledge_base',
        description: 'Search the knowledge base for information',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'The search query',
            },
            type: {
              type: 'string',
              enum: Object.values(KnowledgeType),
              description: 'Type of information to search for',
            },
            limit: {
              type: 'number',
              description: 'Maximum number of results to return',
            },
          },
          required: ['query'],
        },
      },
    ];
    
    logger.debug('AI function definitions configured');
  }

  /**
   * Process a customer message and generate a response
   * @param context Conversation context with message history
   * @returns Promise with AI response
   */
  async processMessage(context: ConversationContext, toolRound = 0): Promise<AIResponse> {
    try {
      logger.debug(`Processing message with ${context.messages.length} messages in history`);
      
      // Get the latest user message
      const latestUserMessage = [...context.messages]
        .reverse()
        .find(m => m.role === 'user');
      
      // Extract appointment info from user message if available
      if (latestUserMessage) {
        // Detect if message might be about scheduling
        const lowerMessage = latestUserMessage.content.toLowerCase();
        const schedulingKeywords = ['agendar', 'marcar', 'consulta', 'horário', 'disponível', 'appointment', 'schedule'];
        
        if (schedulingKeywords.some(keyword => lowerMessage.includes(keyword))) {
          // Use specialized LLM to extract appointment information
          const appointmentInfo = await this.extractAppointmentInfoWithLLM(latestUserMessage.content);
          
          if (appointmentInfo && Object.keys(appointmentInfo).length > 0) {
            logger.debug(`Extracted appointment info with LLM: ${JSON.stringify(appointmentInfo)}`);
            
            // Add appointment info to system message
            const appointmentContext = `
            Extracted appointment information from user message:
            ${appointmentInfo.customerName ? `- Name: ${appointmentInfo.customerName}` : ''}
            ${appointmentInfo.customerPhone ? `- Phone: ${appointmentInfo.customerPhone}` : ''}
            ${appointmentInfo.customerEmail ? `- Email: ${appointmentInfo.customerEmail}` : ''}
            ${appointmentInfo.serviceType ? `- Service: ${appointmentInfo.serviceType}` : ''}
            ${appointmentInfo.preferredDate ? `- Date: ${appointmentInfo.preferredDate}` : ''}
            ${appointmentInfo.preferredTime ? `- Time: ${appointmentInfo.preferredTime}` : ''}
            ${appointmentInfo.notes ? `- Notes: ${appointmentInfo.notes}` : ''}
            ${appointmentInfo.language ? `- Detected language: ${appointmentInfo.language}` : ''}
            
            Use this information to assist with scheduling. Respond to the user in their detected language.
            `;
            
            context.messages.push({
              role: 'system',
              content: appointmentContext
            });
          }
        }
      }
      
      // Check if we need to query the knowledge base
      let knowledgeContext = '';
      if (latestUserMessage) {
        const relevantKnowledge = await this.findRelevantKnowledge(latestUserMessage.content);
        if (relevantKnowledge) {
          knowledgeContext = `
          ---
          The following information from the knowledge base may be helpful:
          ${relevantKnowledge}
          ---
          
          Use the above information to help answer the user's question if relevant.
          `;
          logger.debug('Found relevant knowledge for user query');
        }
      }
      
      const establishment = await getEstablishment(this.tenantId);
      // Prepare messages for the API call
      const messages: Message[] = [
        {
          role: 'system',
          content: this.systemPrompt + `\nToday: ${localDate(new Date())} (${localWeekday(new Date())}), current time ${localTime(new Date())} in ${businessTimezone()}\nEstablishment: ${establishment.name}\nEstablishment instructions: ${establishment.instructions}` + (knowledgeContext ? '\n\n' + knowledgeContext : ''),
        },
        ...recentHistory(context.messages),
      ];

      const lastRound = toolRound >= maxToolRounds;
      // Call OpenAI API
      logger.debug('Calling OpenAI API...');
      const response = await this.openai.chat.completions.create({
        model: config.openai.model,
        messages: messages as ChatCompletionMessageParam[],
        reasoning_effort: 'none',
        max_completion_tokens: 500,
        parallel_tool_calls: false,
        tools: this.functionDefinitions.map(def => ({
          type: 'function',
          function: def,
        })),
        ...(lastRound ? { tool_choice: 'none' as const } : {}),
      });

      const assistantMessage = response.choices[0].message;
      logger.debug('Received response from OpenAI API');
      
      // Process the response
      const aiResponse: AIResponse = {
        content: assistantMessage.content || '',
      };

      // Check if there's a function call
      if (!lastRound && assistantMessage.tool_calls && assistantMessage.tool_calls.length > 0) {
        const toolCall = assistantMessage.tool_calls[0];
        if (toolCall.type === 'function') {
          const recordToolResult = (result: unknown) => {
            context.messages.push(
              { role: 'assistant', content: assistantMessage.content ?? '', tool_calls: [toolCall] },
              { role: 'tool', tool_call_id: toolCall.id, content: JSON.stringify(result) },
            );
          };
          const functionName = toolCall.function.name;
          const argumentsJson = toolCall.function.arguments;
          
          logger.info(`AI suggested function call: ${functionName}`);
          
          try {
            const parsedArgs = JSON.parse(argumentsJson);
            logger.debug(`Function arguments: ${JSON.stringify(parsedArgs)}`);
            
            // Handle knowledge base search function calls directly
            if (functionName === 'search_knowledge_base') {
              const results = await this.handleKnowledgeSearch(parsedArgs);
              
              // Add the results to the conversation as a function response
              recordToolResult(results);
              
              // Generate a new response with the knowledge base results
              return this.processMessage(context, toolRound + 1);
            }
            
            // For check_availability, get the actual data and add to context before returning
            if (functionName === 'check_availability') {
              // Extract appointment info from latest user message
              const latestUserMessage = [...context.messages]
                .reverse()
                .find(m => m.role === 'user');
              
              let extractedInfo: ExtractedAppointmentInfo = {};
              if (latestUserMessage) {
                extractedInfo = await this.extractAppointmentInfoWithLLM(latestUserMessage.content);
              }
              
              // Enrich function arguments with extracted information
              const date = parsedArgs.date || extractedInfo.preferredDate || localDate(new Date());
              
              const duration = parsedArgs.duration || 60;
              
              // Get available slots from calendar service
              const availableSlots = await (await getCalendar(this.tenantId)).getAvailableTimeSlots(
                date,
                duration
              );
              
              // Format available slots for the AI
              let availabilityInfo = '';
              if (availableSlots.length > 0) {
                const formattedDate = zonedTimeToUtc(date, '12:00').toLocaleDateString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  timeZone: businessTimezone()
                });
                
                availabilityInfo = `Disponibilidade para ${formattedDate}:\n`;
                availableSlots.forEach((slot, i) => {
                  const startTime = new Date(slot.startTime).toLocaleTimeString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: businessTimezone()
                  });
                  const endTime = new Date(slot.endTime).toLocaleTimeString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: businessTimezone()
                  });
                  availabilityInfo += `${i + 1}. ${startTime} - ${endTime}\n`;
                });
              } else {
                availabilityInfo = `Não há horários disponíveis para ${date}.`;
              }
              
              // Add availability result to conversation
              recordToolResult({
                date,
                serviceType: extractedInfo.serviceType,
                customerName: extractedInfo.customerName,
                customerPhone: extractedInfo.customerPhone,
                customerEmail: extractedInfo.customerEmail,
                language: extractedInfo.language,
                availableSlots: availableSlots.map(slot => ({
                  startTime: new Date(slot.startTime).toLocaleTimeString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: businessTimezone()
                  }),
                  endTime: new Date(slot.endTime).toLocaleTimeString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                    timeZone: businessTimezone()
                  })
                }))
              });
              
              // Add system message with instructions
              const instructionsContent = 
                `The user is trying to schedule an appointment${extractedInfo.serviceType ? ` for ${extractedInfo.serviceType}` : ''}${extractedInfo.customerName ? ` for ${extractedInfo.customerName}` : ''}. You checked availability and found the following options: ${availabilityInfo}
                
                Please respond to the user in a friendly manner, presenting the available options and asking which time slot they prefer.
                If there are no available slots, suggest alternative dates. Respond in the user's detected language (${extractedInfo.language || 'same as user input'}).`;
              
              context.messages.push({
                role: 'system',
                content: instructionsContent
              });
              
              // Generate a new response with the availability results
              return this.processMessage(context, toolRound + 1);
            }
            
            // For schedule_appointment, process the appointment and add context
            if (functionName === 'schedule_appointment') {
              // Extract appointment info from latest user message
              const latestUserMessage = [...context.messages]
                .reverse()
                .find(m => m.role === 'user');
              
              let extractedInfo: ExtractedAppointmentInfo = {};
              if (latestUserMessage) {
                extractedInfo = await this.extractAppointmentInfoWithLLM(latestUserMessage.content);
              }
              
              // Enrich function arguments with extracted information
              const enrichedArgs = {
                ...parsedArgs,
                customerName: parsedArgs.customerName || extractedInfo.customerName,
                customerPhone: parsedArgs.customerPhone || extractedInfo.customerPhone,
                customerEmail: parsedArgs.customerEmail || extractedInfo.customerEmail,
                eventType: parsedArgs.eventType || extractedInfo.serviceType,
                preferredDate: parsedArgs.preferredDate || extractedInfo.preferredDate,
                notes: parsedArgs.notes || extractedInfo.notes,
              };
              
              // A start time is enough: the calendar adds the duration.
              if (!enrichedArgs.preferredTimeSlot && extractedInfo.preferredTime) {
                enrichedArgs.preferredTimeSlot = extractedInfo.preferredTime;
                
                // Determine duration based on service type
                if (!enrichedArgs.duration) {
                  if (extractedInfo.serviceType?.includes('clareamento')) {
                    enrichedArgs.duration = 90; // 90 minutes for teeth whitening
                  } else if (extractedInfo.serviceType?.includes('limpeza')) {
                    enrichedArgs.duration = 60; // 60 minutes for cleaning
                  } else if (extractedInfo.serviceType?.includes('consulta')) {
                    enrichedArgs.duration = 45; // 45 minutes for regular consultation
                  }
                }
              }
              
              const eventRequest: CalendarEventRequest = {
                ...this.extractCalendarEventRequest(enrichedArgs),
                ...(context.metadata?.channel === 'web' ? { channel: 'web' as const } : {}),
              };
              
              try {
                // Schedule the appointment
                const event = await (await getCalendar(this.tenantId)).scheduleAppointment(eventRequest);
                
                // Format confirmation details
                const eventStartTime = new Date(event.start?.dateTime || '');
                const eventEndTime = new Date(event.end?.dateTime || '');
                
                const formattedDate = eventStartTime.toLocaleDateString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                  timeZone: businessTimezone()
                });
                
                const startTime = eventStartTime.toLocaleTimeString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: businessTimezone()
                });
                
                const endTime = eventEndTime.toLocaleTimeString(extractedInfo.language === 'English' ? 'en-US' : 'pt-BR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  timeZone: businessTimezone()
                });
                
                // Add appointment result to conversation
                recordToolResult({
                  success: true,
                  eventId: event.id,
                  summary: event.summary,
                  date: formattedDate,
                  startTime,
                  endTime,
                  customerName: eventRequest.customerName,
                  language: extractedInfo.language
                });
                
                // Add system message with instructions
                const confirmationContent = 
                  `The appointment has been successfully scheduled for ${eventRequest.customerName}.
                  
                  Appointment details:
                  - Type: ${eventRequest.eventType || 'Consultation'}
                  - Date: ${formattedDate}
                  - Time: ${startTime} to ${endTime}
                  
                  Please confirm the appointment to the user in a friendly way, including all the details above. Respond in the user's detected language (${extractedInfo.language || 'same as user input'}).`;
                
                context.messages.push({
                  role: 'system',
                  content: confirmationContent
                });
                
                // Generate a new response with the appointment results
                return this.processMessage(context, toolRound + 1);
              } catch (error) {
                if (error instanceof BookingError) {
                  recordToolResult({ success: false, error: error.code });
                  context.messages.push({
                    role: 'system',
                    content: (error.code === 'slot_unavailable'
                      ? 'The requested time is already taken, so nothing was scheduled. Tell the customer and offer other times, using check_availability to find them.'
                      : 'Nothing was scheduled because the date or the time is missing or invalid. Ask the customer for the date and time they prefer.')
                      + ` Do not schedule another time until the customer chooses it. Respond in the user's detected language (${extractedInfo.language || 'same as user input'}).`
                  });
                  return this.processMessage(context, toolRound + 1);
                }
                logger.error('Error scheduling appointment:', error);
                
                // Add error message to conversation
                recordToolResult({
                  success: false,
                  error: 'Falha ao agendar compromisso',
                  language: extractedInfo.language
                });
                
                // Add system message with instructions
                const errorContent = 
                  `An error occurred while trying to schedule the appointment. Please inform the user about the problem and ask them to try again later or contact by phone. Respond in the user's detected language (${extractedInfo.language || 'same as user input'}).`;
                
                context.messages.push({
                  role: 'system',
                  content: errorContent
                });
                
                // Generate a new response with the error information
                return this.processMessage(context, toolRound + 1);
              }
            }
            
            // For other function calls, just pass through
            aiResponse.function_call = {
              name: functionName,
              arguments: parsedArgs,
            };
            
            // Determine intent based on function call
            if (functionName === 'schedule_appointment') {
              aiResponse.intent = CustomerIntent.SCHEDULE_APPOINTMENT;
            } else if (functionName === 'check_availability') {
              aiResponse.intent = CustomerIntent.CHECK_AVAILABILITY;
            }
          } catch (error) {
            logger.error('Error parsing function arguments:', error);
          }
        }
      } else {
        // Try to detect intent from response content
        aiResponse.intent = this.detectIntent(assistantMessage.content || '');
        logger.debug(`Detected intent: ${aiResponse.intent}`);
      }

      return aiResponse;
    } catch (error) {
      logger.error('Error calling OpenAI API:', error);
      throw error;
    }
  }

  /**
   * Find relevant knowledge for a user query
   * @param query User's message
   * @returns Formatted knowledge context or empty string if nothing relevant found
   */
  private async findRelevantKnowledge(query: string): Promise<string> {
    try {
      // Search knowledge base for relevant information
      const results = await getKnowledge(this.tenantId).query(query, {
        limit: 3,
        minScore: 0.5,
      });
      
      if (results.length === 0) {
        return '';
      }
      
      // Format results
      let formattedKnowledge = '';
      
      for (const result of results) {
        const { document, score } = result;
        formattedKnowledge += `
        Source: ${document.title} (${document.type})
        Relevance: ${Math.round(score * 100)}%
        Content: ${document.content}
        ---
        `;
      }
      
      return formattedKnowledge.trim();
    } catch (error) {
      logger.error('Error finding relevant knowledge:', error);
      return '';
    }
  }

  /**
   * Handle knowledge base search function calls
   * @param args Search parameters
   * @returns Search results formatted for the assistant
   */
  private async handleKnowledgeSearch(args: {
    query: string;
    type?: KnowledgeType;
    limit?: number;
  }): Promise<{
    query: string;
    results: Array<{
      title: string;
      content: string;
      type: string;
      relevance: number;
    }>;
  }> {
    const { query, type, limit = 5 } = args;
    
    try {
      const searchResults = await getKnowledge(this.tenantId).query(
        query,
        {
          type,
          limit,
          minScore: 0.4,
        }
      );
      
      return {
        query,
        results: searchResults.map(result => ({
          title: result.document.title,
          content: result.document.content,
          type: result.document.type,
          relevance: Math.round(result.score * 100),
        })),
      };
    } catch (error) {
      logger.error('Error searching knowledge base:', error);
      return {
        query,
        results: [],
      };
    }
  }

  /**
   * Detect customer intent from message content
   * @param message Message text
   * @returns Detected intent
   */
  private detectIntent(message: string): CustomerIntent {
    const lowerMessage = message.toLowerCase();
    
    if (
      lowerMessage.includes('schedule') ||
      lowerMessage.includes('appointment') ||
      lowerMessage.includes('book') ||
      lowerMessage.includes('reserve')
    ) {
      return CustomerIntent.SCHEDULE_APPOINTMENT;
    } else if (
      lowerMessage.includes('reschedule') ||
      lowerMessage.includes('change appointment') ||
      lowerMessage.includes('move appointment')
    ) {
      return CustomerIntent.RESCHEDULE_APPOINTMENT;
    } else if (
      lowerMessage.includes('cancel') ||
      lowerMessage.includes('delete appointment')
    ) {
      return CustomerIntent.CANCEL_APPOINTMENT;
    } else if (
      lowerMessage.includes('available') ||
      lowerMessage.includes('when can') ||
      lowerMessage.includes('time slot') ||
      lowerMessage.includes('open slot')
    ) {
      return CustomerIntent.CHECK_AVAILABILITY;
    } else if (
      lowerMessage.includes('help') ||
      lowerMessage.includes('support') ||
      lowerMessage.includes('issue') ||
      lowerMessage.includes('problem')
    ) {
      return CustomerIntent.SUPPORT_REQUEST;
    } else if (
      lowerMessage.includes('complaint') ||
      lowerMessage.includes('unhappy') ||
      lowerMessage.includes('dissatisfied')
    ) {
      return CustomerIntent.COMPLAINT;
    } else if (
      lowerMessage.includes('feedback') ||
      lowerMessage.includes('suggestion') ||
      lowerMessage.includes('review')
    ) {
      return CustomerIntent.FEEDBACK;
    }
    
    return CustomerIntent.GENERAL_INQUIRY;
  }

  /**
   * Extract calendar event request from function call arguments
   * @param args Function call arguments
   * @returns Formatted calendar event request
   */
  extractCalendarEventRequest(args: FunctionCallArguments): CalendarEventRequest {
    return {
      customerName: args.customerName as string,
      customerEmail: args.customerEmail as string | undefined,
      customerPhone: args.customerPhone as string,
      eventType: args.eventType as string,
      preferredDate: args.preferredDate as string | undefined,
      // A start time alone is valid: the calendar adds the duration.
      preferredTimeSlot: (args.preferredTimeSlot || args.preferredTime) as string | undefined,
      duration: args.duration as number | undefined,
      notes: args.notes as string | undefined,
    };
  }

  /**
   * Extract appointment information using a specialized LLM
   * @param message User message text
   * @returns Object with extracted appointment information
   */
  private async extractAppointmentInfoWithLLM(message: string): Promise<ExtractedAppointmentInfo> {
    try {
      // Get current date and time for reference
      const now = new Date();
      const currentDate = localDate(now); // YYYY-MM-DD format
      const currentDay = localWeekday(now); // Monday, Tuesday, etc.
      const currentTime = localTime(now); // HH:MM format

      logger.info(`Current date: ${currentDate}, current day: ${currentDay}, current time: ${currentTime}`);
      
      const extractionPrompt = `
        You are a specialized assistant for extracting appointment scheduling information.

        Analyze the following customer message and extract relevant information for a dental appointment scheduling.
        Today's date is ${currentDate} (${currentDay}), current time is ${currentTime}, use this as reference when interpreting relative dates and times.
        Return ONLY a JSON object with the following properties (use null if not found):
        
        - customerName: customer's name
        - customerPhone: phone number (digits only)
        - customerEmail: customer's email (if mentioned)
        - serviceType: type of dental service requested (e.g., teeth cleaning, whitening, consultation, etc.)
        - preferredDate: preferred date in YYYY-MM-DD format (convert expressions like "tomorrow", "next Monday", etc.)
        - preferredTime: preferred time in HH:MM format (24h)
        - notes: any special observations or requirements
        - language: detected language in the message
        
        Customer message: "${message}"
      `;

      const response = await this.openai.chat.completions.parse({
        model: config.openai.extractionModel,
        messages: [{ role: 'system', content: extractionPrompt }],
        reasoning_effort: 'none',
        max_completion_tokens: 500,
        response_format: zodResponseFormat(appointmentSchema, 'appointment'),
      });

      const parsed = response.choices[0]?.message.parsed;
      if (!parsed) return {};

      // Strict output requires every key. Keep missing fields absent for callers.
      const extractedInfo: ExtractedAppointmentInfo = Object.fromEntries(
        Object.entries(parsed).filter((entry): entry is [string, string] => entry[1] !== null)
      );

      // Additional validation for dates
      if (extractedInfo.preferredDate) {
        try {
          // Ensure the date is in valid YYYY-MM-DD format
          const dateRegex = /^\d{4}-\d{2}-\d{2}$/;
          if (!dateRegex.test(extractedInfo.preferredDate)) {
            logger.warn(`Invalid date format received: ${extractedInfo.preferredDate}, converting to proper format`);
            const date = new Date(extractedInfo.preferredDate);
            if (!isNaN(date.getTime())) {
              // Such strings parse as server-local time, so read the calendar day back locally.
              extractedInfo.preferredDate = [
                date.getFullYear(),
                String(date.getMonth() + 1).padStart(2, '0'),
                String(date.getDate()).padStart(2, '0'),
              ].join('-');
            }
          }
        } catch (error) {
          logger.error('Error validating date format:', error);
        }
      }
      logger.info('Extracted appointment info');
      return extractedInfo;
    } catch (error) {
      logger.error('Error extracting appointment info with LLM:', error);
      return {};
    }
  }
}

const agents = new Map<string, AIService>();
export function getAI(tenantId: string): AIService {
  if (!tenantId) throw new Error('Establishment is required');
  let agent = agents.get(tenantId);
  if (!agent) { agent = new AIService(tenantId); agents.set(tenantId, agent); }
  return agent;
}