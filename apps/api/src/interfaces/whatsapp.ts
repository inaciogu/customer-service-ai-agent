export interface WhatsAppMessageText {
  body: string;
}

export interface WhatsAppMessageMedia {
  id?: string;
  link?: string;
}

export interface WhatsAppProfileInfo {
  name: string;
}

export interface WhatsAppMetadata {
  display_phone_number: string;
  phone_number_id: string;
}

export interface WhatsAppMessageContact {
  profile: WhatsAppProfileInfo;
  wa_id: string;
}

export interface WhatsAppMessage {
  from: string;
  id: string;
  timestamp: string;
  type: 'text' | 'image' | 'audio' | 'document' | 'button' | 'interactive';
  text?: WhatsAppMessageText;
  image?: WhatsAppMessageMedia;
  audio?: WhatsAppMessageMedia;
  document?: WhatsAppMessageMedia;
  button?: {
    text: string;
    payload: string;
  };
  interactive?: {
    type: string;
    button_reply?: {
      id: string;
      title: string;
    };
    list_reply?: {
      id: string;
      title: string;
      description: string;
    };
  };
  context?: {
    id: string;
    from: string;
    forwarded: boolean;
  };
}

export interface WhatsAppWebhookEvent {
  object: string;
  entry: Array<{
    id: string;
    changes: Array<{
      value: {
        messaging_product: string;
        metadata: WhatsAppMetadata;
        contacts?: WhatsAppMessageContact[];
        messages?: WhatsAppMessage[];
        statuses?: Array<{
          id: string;
          recipient_id: string;
          status: 'sent' | 'delivered' | 'read' | 'failed';
          timestamp: string;
          errors?: Array<{
            code: number;
            title: string;
          }>;
        }>;
      };
      field: string;
    }>;
  }>;
}

export interface WhatsAppSendMessageResponse {
  messaging_product: string;
  contacts: Array<{
    input: string;
    wa_id: string;
  }>;
  messages: Array<{
    id: string;
  }>;
}

// New types to replace 'any' usages
export interface WhatsAppWebhookMessageData {
  messaging_product: string;
  metadata: WhatsAppMetadata;
  contacts: WhatsAppMessageContact[];
  messages: WhatsAppMessage[];
}

export interface MessageReadResponse {
  success: boolean;
}

export interface TimeSlot {
  startTime: string;
  endTime: string;
}

export interface AvailabilityResult {
  date: string;
  availableSlots: TimeSlot[];
}

export interface FunctionCallArguments {
  [key: string]: string | number | boolean | object | undefined;
} 