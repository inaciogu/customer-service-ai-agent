import { google, calendar_v3 } from 'googleapis';
import config from '../config/env';
import {
  BookingError,
  CalendarEvent,
  CalendarTimeSlot,
  CalendarEventRequest,
} from '../interfaces/calendar';
import { OAuth2Client, CodeChallengeMethod, Credentials } from 'google-auth-library';
import logger from '../utils/logger';
import { businessTimezone, zonedTimeToUtc } from '../utils/time';
import crypto from 'crypto';
import { readIntegration, writeIntegration } from '../storage';

type OAuthAttempt = { sessionId: string; verifier: string; expiresAt: number };
type CalendarStatus = 'connected' | 'disconnected' | 'unconfigured' | 'revoked';

export class CalendarService {
  private calendar: calendar_v3.Calendar;
  private calendarId: string;
  private auth: OAuth2Client;
  private attempts = new Map<string, OAuthAttempt>();
  private email?: string;
  private revoked = false;
  private credentialWrites: Promise<unknown> = Promise.resolve();

  private serializeCredentials<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.credentialWrites.then(operation, operation);
    this.credentialWrites = next.catch(() => undefined);
    return next;
  }
  private bookings: Promise<unknown> = Promise.resolve();

  // The availability check and the insert must not interleave with another booking.
  private serializeBookings<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.bookings.then(operation, operation);
    this.bookings = next.catch(() => undefined);
    return next;
  }
  readonly ready: Promise<void>;

  constructor(private readonly tenantId: string) {
    this.auth = new google.auth.OAuth2({
      clientId: config.googleCalendar.clientId,
      clientSecret: config.googleCalendar.clientSecret,
      redirectUri: config.googleCalendar.redirectUrl,
    });
    this.calendar = google.calendar({ version: 'v3', auth: this.auth });
    this.calendarId = 'primary';
    this.ready = this.loadTokens();
  }

  private async loadTokens(): Promise<void> {
    const stored = await readIntegration<{ tokens: Credentials; email?: string }>(
      this.tenantId,
      'google',
    );
    if (stored?.tokens) this.auth.setCredentials(stored.tokens);
    this.email = stored?.email;
  }

  private async saveTokens(
    tokens: typeof this.auth.credentials,
    email = this.email,
  ): Promise<void> {
    await writeIntegration(this.tenantId, 'google', { tokens, email });
  }

  getLabel(): string | undefined {
    return this.email;
  }

  getStatus(): CalendarStatus {
    if (
      !config.googleCalendar.clientId ||
      !config.googleCalendar.clientSecret ||
      !config.googleCalendar.redirectUrl
    ) {
      return 'unconfigured';
    }
    if (this.revoked) return 'revoked';
    return this.auth.credentials.refresh_token || this.isAuthenticated()
      ? 'connected'
      : 'disconnected';
  }

  getAuthUrl(sessionId: string): string {
    if (this.getStatus() === 'unconfigured') throw new Error('Google Calendar is not configured');
    const now = Date.now();
    for (const [key, attempt] of this.attempts) {
      if (attempt.expiresAt <= now) this.attempts.delete(key);
    }
    const state = crypto.randomBytes(32).toString('base64url');
    const verifier = crypto.randomBytes(64).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    this.attempts.set(state, { sessionId, verifier, expiresAt: now + 10 * 60 * 1000 });
    return this.auth.generateAuthUrl({
      access_type: 'offline',
      scope: [
        'openid',
        'email',
        'https://www.googleapis.com/auth/calendar.events',
        'https://www.googleapis.com/auth/calendar.freebusy',
      ],
      state,
      code_challenge: challenge,
      code_challenge_method: 'S256' as CodeChallengeMethod,
      prompt: 'select_account consent',
    });
  }

  private consumeAttempt(state: string, sessionId: string): OAuthAttempt {
    const attempt = this.attempts.get(state);
    if (!attempt || attempt.expiresAt <= Date.now() || attempt.sessionId !== sessionId) {
      if (attempt && attempt.expiresAt <= Date.now()) this.attempts.delete(state);
      throw new Error('Invalid or expired authorization attempt');
    }
    this.attempts.delete(state);
    return attempt;
  }

  cancelAttempt(state: string, sessionId: string): void {
    this.consumeAttempt(state, sessionId);
  }

  async setCredentials(code: string, state: string, sessionId: string): Promise<void> {
    const attempt = this.consumeAttempt(state, sessionId);
    const { tokens } = await this.auth.getToken({ code, codeVerifier: attempt.verifier });
    const granted = tokens.scope?.split(' ');
    if (
      granted &&
      !granted.includes('https://www.googleapis.com/auth/calendar') &&
      (!granted.includes('https://www.googleapis.com/auth/calendar.events') ||
        !granted.includes('https://www.googleapis.com/auth/calendar.freebusy'))
    ) {
      throw new Error('Required Calendar permissions were not granted');
    }
    if (!tokens.refresh_token) throw new Error('Google did not return a refresh token');
    // Query Google's authenticated userinfo endpoint using this exchange's access
    // token rather than the service's currently connected account.
    const email = await this.getVerifiedEmail(tokens);
    await this.serializeCredentials(async () => {
      await this.saveTokens(tokens, email);
      this.auth.setCredentials(tokens);
      this.email = email;
      this.revoked = false;
    });
  }

  private async getVerifiedEmail(tokens: typeof this.auth.credentials): Promise<string> {
    const candidate = new google.auth.OAuth2({
      clientId: config.googleCalendar.clientId,
      clientSecret: config.googleCalendar.clientSecret,
    });
    candidate.setCredentials(tokens);
    const info = await google.oauth2({ version: 'v2', auth: candidate }).userinfo.get();
    if (!info.data.email || info.data.verified_email !== true)
      throw new Error('Google account email could not be verified');
    return info.data.email;
  }

  private async refreshGoogleTokens(credentials: Credentials) {
    const candidate = new google.auth.OAuth2({
      clientId: config.googleCalendar.clientId,
      clientSecret: config.googleCalendar.clientSecret,
    });
    candidate.setCredentials({ ...credentials });
    return candidate.refreshAccessToken();
  }

  async refreshAccessToken(): Promise<boolean> {
    const previous = this.auth.credentials;
    if (!previous.refresh_token) return false;
    try {
      const response = await this.refreshGoogleTokens(previous);
      return await this.serializeCredentials(async () => {
        // A reconnect may have completed while the old token refresh was in flight.
        if (this.auth.credentials !== previous) return this.isAuthenticated();
        const tokens = {
          ...previous,
          ...response.credentials,
          refresh_token: response.credentials.refresh_token || previous.refresh_token,
        };
        await this.saveTokens(tokens);
        this.auth.setCredentials(tokens);
        this.revoked = false;
        return true;
      });
    } catch (error: any) {
      if (this.auth.credentials === previous && error?.response?.data?.error === 'invalid_grant')
        this.revoked = true;
      logger.warn('Could not refresh Google Calendar credentials');
      return false;
    }
  }
  /**
   * Create a new event in Google Calendar
   * @param event Event details
   * @returns Promise with created event
   */
  async createEvent(
    event: CalendarEvent,
    sendUpdates: 'all' | 'none' = 'all',
  ): Promise<calendar_v3.Schema$Event> {
    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();

      logger.info(`Creating calendar event: ${event.summary}`);
      const response = await this.calendar.events.insert({
        calendarId: this.calendarId,
        requestBody: event as calendar_v3.Schema$Event,
        sendUpdates, // 'all' sends notifications to attendees
      });

      logger.info(`Calendar event created successfully with ID: ${response.data.id}`);
      return response.data;
    } catch (error) {
      logger.error('Error creating calendar event');
      throw error;
    }
  }

  /** Busy periods in a range. Fails rather than reporting an unreadable calendar as free. */
  private async busyPeriods(
    start: Date,
    end: Date,
    timeZone: string,
  ): Promise<calendar_v3.Schema$TimePeriod[]> {
    const response = await this.calendar.freebusy.query({
      requestBody: {
        timeMin: start.toISOString(),
        timeMax: end.toISOString(),
        timeZone,
        items: [{ id: this.calendarId }],
      },
    });
    // Only one calendar is requested, whichever id Google uses for it in the answer.
    const [calendar] = Object.values(response.data.calendars ?? {});
    if (!calendar || calendar.errors?.length) throw new Error('Calendar availability is unknown');
    return calendar.busy ?? [];
  }

  /**
   * Check availability for a specific date and time range
   * @param date Date to check in YYYY-MM-DD format
   * @param startTime Start time in HH:MM format
   * @param endTime End time in HH:MM format
   * @param timeZone Time zone
   * @returns Promise with boolean indicating availability
   */
  async checkAvailability(
    date: string,
    startTime: string,
    endTime: string,
    timeZone = businessTimezone(),
  ): Promise<boolean> {
    const startDateTime = zonedTimeToUtc(date, startTime, timeZone);
    const endDateTime = zonedTimeToUtc(date, endTime, timeZone);

    logger.debug(`Checking calendar availability for ${date} from ${startTime} to ${endTime}`);

    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();

      const busySlots = await this.busyPeriods(startDateTime, endDateTime, timeZone);
      const isAvailable = busySlots.length === 0;

      logger.debug(
        `Availability check result for ${date} ${startTime}-${endTime}: ${isAvailable ? 'Available' : 'Busy'}`,
      );
      return isAvailable;
    } catch (error) {
      logger.error('Error checking calendar availability');
      throw error;
    }
  }

  /**
   * Get available time slots for a specific date
   * @param date Date to check in YYYY-MM-DD format
   * @param duration Duration of the appointment in minutes
   * @param startHour Business hours start (24h format)
   * @param endHour Business hours end (24h format)
   * @param timeZone Time zone
   * @returns Promise with array of available time slots
   */
  async getAvailableTimeSlots(
    date: string,
    duration = 60,
    startHour = 9,
    endHour = 17,
    timeZone = businessTimezone(),
  ): Promise<CalendarTimeSlot[]> {
    const startDateTime = zonedTimeToUtc(date, `${startHour}:00`, timeZone);
    const endDateTime = zonedTimeToUtc(date, `${endHour}:00`, timeZone);

    logger.info(`Getting available time slots for ${date} with duration ${duration} minutes`);

    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();

      // Get busy periods
      const busySlots = await this.busyPeriods(startDateTime, endDateTime, timeZone);
      logger.debug(`Found ${busySlots.length} busy slots for ${date}`);

      // Generate all possible time slots
      const slots: CalendarTimeSlot[] = [];
      const slotInterval = duration; // in minutes
      let currentSlot = new Date(startDateTime);

      while (currentSlot < endDateTime) {
        const slotStart = new Date(currentSlot);
        currentSlot = new Date(currentSlot.getTime() + slotInterval * 60_000);

        if (currentSlot > endDateTime) {
          break;
        }

        const slotEnd = new Date(currentSlot);
        let isAvailable = true;

        // Check if slot overlaps with any busy period
        for (const busy of busySlots) {
          const busyStart = new Date(busy.start as string);
          const busyEnd = new Date(busy.end as string);

          if (
            (slotStart >= busyStart && slotStart < busyEnd) ||
            (slotEnd > busyStart && slotEnd <= busyEnd) ||
            (slotStart <= busyStart && slotEnd >= busyEnd)
          ) {
            isAvailable = false;
            break;
          }
        }

        slots.push({
          startTime: slotStart.toISOString(),
          endTime: slotEnd.toISOString(),
          available: isAvailable,
        });
      }

      // Filter only available slots
      const availableSlots = slots.filter((slot) => slot.available);
      logger.info(
        `Found ${availableSlots.length} available slots out of ${slots.length} total slots for ${date}`,
      );

      return availableSlots;
    } catch (error) {
      logger.error('Error getting available time slots');
      throw error;
    }
  }

  /** The requested period. A slot without an end time uses the duration (60 minutes by default). */
  private requestedPeriod(request: CalendarEventRequest, timeZone: string) {
    const { preferredDate, preferredTimeSlot, duration } = request;
    if (!preferredDate || !preferredTimeSlot) throw new BookingError('time_required');
    const [startTime, endTime] = preferredTimeSlot.split(/[-–]/);
    const start = zonedTimeToUtc(preferredDate, startTime, timeZone);
    const end = endTime?.trim()
      ? zonedTimeToUtc(preferredDate, endTime, timeZone)
      : new Date(start.getTime() + (duration || 60) * 60_000);
    // Also rejects invalid dates, whose comparison is always false.
    if (!(end > start)) throw new BookingError('time_required');
    return { start, end };
  }

  /**
   * Schedule an appointment based on customer request
   * @param request Customer appointment request
   * @returns Promise with created event
   */
  async scheduleAppointment(request: CalendarEventRequest): Promise<calendar_v3.Schema$Event> {
    const timeZone = businessTimezone();
    const { start: startDateTime, end: endDateTime } = this.requestedPeriod(request, timeZone);

    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();

      logger.info(
        `Scheduling appointment for ${request.customerName}, event type: ${request.eventType}`,
      );

      // Web visitors are anonymous: never let them make Google email an arbitrary address.
      const web = request.channel === 'web';
      const description = [
        `Phone: ${request.customerPhone}`,
        web && request.customerEmail ? `Email: ${request.customerEmail}` : '',
        request.notes ? `\nNotes: ${request.notes}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      // Create event object
      const event: CalendarEvent = {
        summary: `${request.eventType} with ${request.customerName}`,
        description,
        start: {
          dateTime: startDateTime.toISOString(),
          timeZone,
        },
        end: {
          dateTime: endDateTime.toISOString(),
          timeZone,
        },
        ...(!web && request.customerEmail
          ? { attendees: [{ email: request.customerEmail, name: request.customerName }] }
          : {}),
        reminders: {
          useDefault: false,
          overrides: [
            { method: 'email', minutes: 60 },
            { method: 'popup', minutes: 10 },
          ],
        },
      };

      const createdEvent = await this.serializeBookings(async () => {
        const busy = await this.busyPeriods(startDateTime, endDateTime, timeZone);
        if (busy.length) throw new BookingError('slot_unavailable');
        return this.createEvent(event, web ? 'none' : 'all');
      });
      logger.info(`Appointment scheduled successfully with ID: ${createdEvent.id}`);

      return createdEvent;
    } catch (error) {
      if (error instanceof BookingError) logger.info('Requested appointment time is not available');
      else logger.error('Error scheduling appointment');
      throw error;
    }
  }

  /**
   * Get upcoming events for the next n days
   * @param days Number of days to look ahead
   * @returns Promise with list of events
   */
  async getUpcomingEvents(days = 7): Promise<calendar_v3.Schema$Event[]> {
    const now = new Date();
    const future = new Date();
    future.setDate(future.getDate() + days);

    logger.info(`Getting upcoming events for the next ${days} days`);

    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();

      const response = await this.calendar.events.list({
        calendarId: this.calendarId,
        timeMin: now.toISOString(),
        timeMax: future.toISOString(),
        singleEvents: true,
        orderBy: 'startTime',
      });

      const events = response.data.items || [];
      logger.info(`Found ${events.length} upcoming events`);

      return events;
    } catch (error) {
      logger.error('Error getting upcoming events');
      throw error;
    }
  }

  /**
   * Verifica se o cliente está autenticado com o Google Calendar
   * @returns Verdadeiro se autenticado, falso caso contrário
   */
  isAuthenticated(): boolean {
    return !!(
      this.auth.credentials &&
      this.auth.credentials.access_token &&
      (this.auth.credentials.expiry_date === undefined ||
        (this.auth.credentials.expiry_date && this.auth.credentials.expiry_date > Date.now()))
    );
  }

  /**
   * Verifica e atualiza o token se necessário antes de fazer chamadas à API
   */
  private async ensureValidToken(): Promise<void> {
    if (!this.isAuthenticated()) {
      if (this.auth.credentials && this.auth.credentials.refresh_token) {
        logger.debug('Access token expired, refreshing...');
        const refreshed = await this.refreshAccessToken();
        if (!refreshed) {
          throw new Error('Failed to refresh access token and no valid token available');
        }
      } else {
        throw new Error('Not authenticated with Google Calendar and no refresh token available');
      }
    }
  }
}

const instances = new Map<string, CalendarService>();
export async function getCalendar(tenantId: string): Promise<CalendarService> {
  if (!tenantId) throw new Error('Missing tenant');
  let service = instances.get(tenantId);
  if (!service) {
    service = new CalendarService(tenantId);
    instances.set(tenantId, service);
  }
  try {
    await service.ready;
    return service;
  } catch (error) {
    if (instances.get(tenantId) === service) instances.delete(tenantId);
    throw error;
  }
}
