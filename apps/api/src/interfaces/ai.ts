import type { ChatCompletionMessageFunctionToolCall } from 'openai/resources';

export type Message =
  | { role: 'tool'; tool_call_id: string; content: string }
  | { role: 'assistant'; tool_calls: ChatCompletionMessageFunctionToolCall[]; content: string }
  | ConversationMessage;

interface ConversationMessage {
  role: 'system' | 'user' | 'assistant' | 'function';
  content: string;
  name?: string;
  function_call?: {
    name: string;
    arguments: string;
  };
}

export interface ConversationMetadata {
  userName?: string;
  lastInteractionTopic?: string;
  preferredLanguage?: string;
  timezone?: string;
  [key: string]: any;
}

export interface ConversationContext {
  userId: string;
  userName?: string;
  messages: Message[];
  lastInteractionTime: Date;
  intent?: CustomerIntent;
  metadata?: ConversationMetadata;
}

export enum CustomerIntent {
  GENERAL_INQUIRY = 'general_inquiry',
  SCHEDULE_APPOINTMENT = 'schedule_appointment',
  RESCHEDULE_APPOINTMENT = 'reschedule_appointment',
  CANCEL_APPOINTMENT = 'cancel_appointment',
  CHECK_AVAILABILITY = 'check_availability',
  SUPPORT_REQUEST = 'support_request',
  COMPLAINT = 'complaint',
  FEEDBACK = 'feedback',
  UNKNOWN = 'unknown'
}

export interface AIFunctionPropertyDefinition {
  type: string;
  description?: string;
  enum?: string[];
}

export interface AIFunctionDefinition {
  name: string;
  description: string;
  parameters: {
    type: string;
    properties?: Record<string, AIFunctionPropertyDefinition>;
    required?: string[];
  };
}

export interface AIResponseEntity {
  value: string;
  type: string;
  confidence?: number;
}

export interface AIFunctionCallResult {
  name: string;
  arguments: Record<string, string | number | boolean | object>;
}

export interface AIResponse {
  content: string;
  intent?: CustomerIntent;
  suggestedActions?: string[];
  entities?: Record<string, AIResponseEntity>;
  function_call?: AIFunctionCallResult;
} 