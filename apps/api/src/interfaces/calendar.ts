export interface CalendarEventTime {
  dateTime: string;
  timeZone: string;
}

export interface CalendarEvent {
  summary: string;
  description?: string;
  location?: string;
  start: CalendarEventTime;
  end: CalendarEventTime;
  attendees?: Array<{
    email: string;
    name?: string;
    responseStatus?: 'needsAction' | 'declined' | 'tentative' | 'accepted';
  }>;
  reminders?: {
    useDefault: boolean;
    overrides?: Array<{
      method: 'email' | 'popup';
      minutes: number;
    }>;
  };
  colorId?: string;
  visibility?: 'default' | 'public' | 'private';
  status?: 'confirmed' | 'tentative' | 'cancelled';
}

export interface CalendarTimeSlot {
  startTime: string;
  endTime: string;
  available: boolean;
}

export interface CalendarEventRequest {
  customerName: string;
  customerEmail?: string;
  customerPhone: string;
  eventType: string;
  preferredDate?: string;
  preferredTimeSlot?: string;
  duration?: number; // in minutes
  notes?: string;
  channel?: 'web';
}

/** A booking the customer can fix by choosing another time; nothing was created. */
export class BookingError extends Error {
  constructor(public readonly code: 'time_required' | 'slot_unavailable') {
    super(code);
  }
}
