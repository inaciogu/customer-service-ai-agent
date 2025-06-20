import { google, calendar_v3 } from 'googleapis';
import config from '../config/env';
import { CalendarEvent, CalendarTimeSlot, CalendarEventRequest } from '../interfaces/calendar';
import { OAuth2Client, CodeChallengeMethod } from 'google-auth-library';
import logger from '../utils/logger';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

class CalendarService {
  private calendar: calendar_v3.Calendar;
  private calendarId: string;
  private auth: OAuth2Client;
  private codeVerifier: string | null = null;
  private tokenPath: string;

  constructor() {
    // Initialize with OAuth2 client
    this.auth = new google.auth.OAuth2({
      clientId: config.googleCalendar.clientId,
      clientSecret: config.googleCalendar.clientSecret,
      redirectUri: config.googleCalendar.redirectUrl,
    });
    
    this.calendar = google.calendar({ version: 'v3', auth: this.auth });
    this.calendarId = config.googleCalendar.calendarId;
    
    // Set up token storage path
    this.tokenPath = path.join(__dirname, '../../tokens.json');
    
    // Ensure the tokens directory exists
    this.ensureTokenDirectory();
    
    // Try to load existing tokens
    this.loadTokens();
    
    logger.info('Calendar service initialized');
  }

  /**
   * Garante que o diretório para armazenar os tokens existe
   */
  private ensureTokenDirectory(): void {
    const tokenDir = path.dirname(this.tokenPath);
    try {
      if (!fs.existsSync(tokenDir)) {
        fs.mkdirSync(tokenDir, { recursive: true });
        logger.info(`Created token directory: ${tokenDir}`);
      }
    } catch (error) {
      logger.error(`Error creating token directory: ${tokenDir}`, error);
    }
  }

  /**
   * Carrega tokens salvos do arquivo JSON
   */
  private loadTokens(): void {
    try {
      if (fs.existsSync(this.tokenPath)) {
        const tokenData = fs.readFileSync(this.tokenPath, 'utf8');
        
        try {
          const tokens = JSON.parse(tokenData);
          
          // Verifica se os tokens ainda são válidos
          if (tokens && tokens.expiry_date && tokens.expiry_date > Date.now()) {
            logger.info('Loading saved tokens from file');
            this.auth.setCredentials(tokens);
          } else {
            logger.info('Saved tokens expired, need to re-authenticate');
          }
        } catch (parseError) {
          logger.error('Error parsing token file:', parseError);
          // Backup and recreate the token file if it's corrupted
          this.backupCorruptedTokenFile();
        }
      } else {
        logger.info('No saved tokens found, authentication required');
      }
    } catch (error) {
      logger.error('Error loading tokens from file:', error);
    }
  }

  /**
   * Cria um backup do arquivo de tokens corrompido
   */
  private backupCorruptedTokenFile(): void {
    try {
      const backupPath = `${this.tokenPath}.backup.${Date.now()}`;
      fs.copyFileSync(this.tokenPath, backupPath);
      logger.info(`Backed up corrupted token file to ${backupPath}`);
      
      // Remove the corrupted file
      fs.unlinkSync(this.tokenPath);
      logger.info('Removed corrupted token file');
    } catch (error) {
      logger.error('Error backing up corrupted token file:', error);
    }
  }

  /**
   * Salva tokens em um arquivo JSON
   * @param tokens Tokens a serem salvos
   */
  private saveTokens(tokens: any): void {
    try {
      // Garante que o arquivo só pode ser lido pelo usuário atual
      const fileMode = 0o600; // Read/write for owner only
      
      // Salva os tokens com formatação para facilitar leitura
      fs.writeFileSync(this.tokenPath, JSON.stringify(tokens, null, 2), { 
        mode: fileMode,
        flag: 'w'
      });
      
      // Verifica se as permissões foram aplicadas corretamente
      try {
        fs.chmodSync(this.tokenPath, fileMode);
      } catch (chmodError) {
        logger.warn('Could not set restrictive permissions on token file:', chmodError);
      }
      
      logger.info('Tokens saved to file successfully');
    } catch (error) {
      logger.error('Error saving tokens to file:', error);
    }
  }

  /**
   * Gera um code verifier para PKCE
   * @returns string com o code verifier
   */
  private generateCodeVerifier(): string {
    return crypto.randomBytes(64)
      .toString('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');
  }

  /**
   * Gera um code challenge a partir do code verifier
   * @param verifier Code verifier
   * @returns string com o code challenge
   */
  private generateCodeChallenge(verifier: string): string {
    const hash = crypto.createHash('sha256')
      .update(verifier)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=/g, '');
    return hash;
  }

  /**
   * Retorna a URL de autorização com PKCE
   * @returns URL para autorização OAuth2
   */
  getAuthUrl() {
    // Gera um novo code verifier
    this.codeVerifier = this.generateCodeVerifier();
    
    // Gera o code challenge a partir do verifier
    const codeChallenge = this.generateCodeChallenge(this.codeVerifier);
    
    // Gera a URL de autorização com PKCE
    const authUrl = this.auth.generateAuthUrl({
      access_type: 'offline',
      scope: [
        'https://www.googleapis.com/auth/calendar.events',
        'https://www.googleapis.com/auth/calendar.freebusy',
      ],
      code_challenge: codeChallenge,
      code_challenge_method: 'S256' as CodeChallengeMethod,
      // Força a exibição do prompt de consentimento para garantir que sempre recebamos um refresh token
      prompt: 'consent'
    });
    
    logger.info('Generated OAuth2 authorization URL with PKCE');
    return authUrl;
  }

  /**
   * Define as credenciais com o código de autorização e code verifier
   * @param code Código de autorização
   */
  async setCredentials(code: string) {
    try {
      if (!this.codeVerifier) {
        throw new Error('Code verifier not found. Please start the authorization flow again.');
      }
      
      logger.info(`Exchanging authorization code for tokens with code verifier`);
      const { tokens } = await this.auth.getToken({
        code,
        codeVerifier: this.codeVerifier,
      });
      
      this.auth.setCredentials(tokens);
      
      // Salva os tokens no arquivo
      this.saveTokens(tokens);
      
      this.codeVerifier = null;
      
      logger.info('Successfully obtained and set Google Calendar access tokens');
      return tokens;
    } catch (error: any) {
      console.log(error.response?.data || error);
      logger.error('Error setting credentials:', error?.response?.data || error);
      throw error;
    }
  }

  /**
   * Atualiza o token de acesso usando o refresh token
   */
  async refreshAccessToken(): Promise<boolean> {
    try {
      if (!this.auth.credentials.refresh_token) {
        logger.error('No refresh token available');
        return false;
      }

      logger.info('Refreshing access token');
      const response = await this.auth.refreshAccessToken();
      const tokens = response.credentials;
      
      // Salva os novos tokens
      this.saveTokens(tokens);
      
      logger.info('Access token refreshed successfully');
      return true;
    } catch (error) {
      logger.error('Error refreshing access token:', error);
      return false;
    }
  }

  /**
   * Create a new event in Google Calendar
   * @param event Event details
   * @returns Promise with created event
   */
  async createEvent(event: CalendarEvent): Promise<calendar_v3.Schema$Event> {
    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();
      
      logger.info(`Creating calendar event: ${event.summary}`);
      const response = await this.calendar.events.insert({
        calendarId: this.calendarId,
        requestBody: event as calendar_v3.Schema$Event,
        sendUpdates: 'all', // Send notifications to attendees
      });
      
      logger.info(`Calendar event created successfully with ID: ${response.data.id}`);
      return response.data;
    } catch (error) {
      logger.error('Error creating calendar event:', error);
      throw error;
    }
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
    timeZone = 'America/New_York'
  ): Promise<boolean> {
    const startDateTime = new Date(`${date}T${startTime}`);
    const endDateTime = new Date(`${date}T${endTime}`);
    
    logger.debug(`Checking calendar availability for ${date} from ${startTime} to ${endTime}`);
    
    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();
      
      const response = await this.calendar.freebusy.query({
        requestBody: {
          timeMin: startDateTime.toISOString(),
          timeMax: endDateTime.toISOString(),
          timeZone,
          items: [{ id: this.calendarId }],
        },
      });
      
      const busySlots = response.data.calendars?.[this.calendarId]?.busy || [];
      const isAvailable = busySlots.length === 0;
      
      logger.debug(`Availability check result for ${date} ${startTime}-${endTime}: ${isAvailable ? 'Available' : 'Busy'}`);
      return isAvailable;
    } catch (error) {
      logger.error('Error checking calendar availability:', error);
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
    timeZone = 'America/New_York'
  ): Promise<CalendarTimeSlot[]> {
    const startDateTime = new Date(`${date}T${String(startHour).padStart(2, '0')}:00:00`);
    const endDateTime = new Date(`${date}T${String(endHour).padStart(2, '0')}:00:00`);
    
    logger.info(`Getting available time slots for ${date} with duration ${duration} minutes`);
    
    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();
      
      // Get busy periods
      const response = await this.calendar.freebusy.query({
        requestBody: {
          timeMin: startDateTime.toISOString(),
          timeMax: endDateTime.toISOString(),
          timeZone,
          items: [{ id: this.calendarId }],
        },
      });
      
      const busySlots = response.data.calendars?.[this.calendarId]?.busy || [];
      logger.debug(`Found ${busySlots.length} busy slots for ${date}`);
      
      // Generate all possible time slots
      const slots: CalendarTimeSlot[] = [];
      const slotInterval = duration; // in minutes
      let currentSlot = new Date(startDateTime);
      
      while (currentSlot < endDateTime) {
        const slotStart = new Date(currentSlot);
        currentSlot.setMinutes(currentSlot.getMinutes() + slotInterval);
        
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
      logger.info(`Found ${availableSlots.length} available slots out of ${slots.length} total slots for ${date}`);
      
      return availableSlots;
    } catch (error) {
      logger.error('Error getting available time slots:', error);
      throw error;
    }
  }

  /**
   * Schedule an appointment based on customer request
   * @param request Customer appointment request
   * @returns Promise with created event
   */
  async scheduleAppointment(request: CalendarEventRequest): Promise<calendar_v3.Schema$Event> {
    try {
      // Ensure token is valid before making API call
      await this.ensureValidToken();
      
      logger.info(`Scheduling appointment for ${request.customerName}, event type: ${request.eventType}`);
      
      // Parse date and time
      let startDateTime: Date;
      let endDateTime: Date;
      
      if (request.preferredDate && request.preferredTimeSlot) {
        const [startTime, endTime] = request.preferredTimeSlot.split('-');
        startDateTime = new Date(`${request.preferredDate}T${startTime.trim()}`);
        endDateTime = new Date(`${request.preferredDate}T${endTime.trim()}`);
        logger.debug(`Using customer's preferred date/time: ${request.preferredDate} ${request.preferredTimeSlot}`);
      } else {
        // Default to current time + 1 day at noon if no preference
        startDateTime = new Date();
        startDateTime.setDate(startDateTime.getDate() + 1);
        startDateTime.setHours(12, 0, 0, 0);
        
        endDateTime = new Date(startDateTime);
        endDateTime.setMinutes(endDateTime.getMinutes() + (request.duration || 60));
        logger.debug(`Using default date/time: ${startDateTime.toISOString()}`);
      }
      
      // Create event object
      const event: CalendarEvent = {
        summary: `${request.eventType} with ${request.customerName}`,
        description: request.notes 
          ? `Phone: ${request.customerPhone}\n\nNotes: ${request.notes}`
          : `Phone: ${request.customerPhone}`,
        start: {
          dateTime: startDateTime.toISOString(),
          timeZone: 'America/New_York',
        },
        end: {
          dateTime: endDateTime.toISOString(),
          timeZone: 'America/New_York',
        },
        attendees: [
          {
            email: request.customerEmail || 'customer@example.com',
            name: request.customerName,
          },
        ],
        reminders: {
          useDefault: false,
          overrides: [
            { method: 'email', minutes: 60 },
            { method: 'popup', minutes: 10 },
          ],
        },
      };
      
      const createdEvent = await this.createEvent(event);
      logger.info(`Appointment scheduled successfully with ID: ${createdEvent.id}`);
      
      return createdEvent;
    } catch (error) {
      logger.error('Error scheduling appointment:', error);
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
      logger.error('Error getting upcoming events:', error);
      throw error;
    }
  }

  /**
   * Verifica se o cliente está autenticado com o Google Calendar
   * @returns Verdadeiro se autenticado, falso caso contrário
   */
  isAuthenticated(): boolean {
    return !!(this.auth.credentials && 
      this.auth.credentials.access_token && 
      (this.auth.credentials.expiry_date === undefined || 
       (this.auth.credentials.expiry_date && this.auth.credentials.expiry_date > Date.now())));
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

export default new CalendarService(); 