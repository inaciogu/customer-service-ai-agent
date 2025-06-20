import { ConversationContext, CustomerIntent, Message, ConversationMetadata } from '../interfaces/ai';
import logger from '../utils/logger';

class ConversationService {
  private conversations: Map<string, ConversationContext>;
  private readonly maxConversationAge = 1000 * 60 * 60 * 24; // 24 hours
  
  constructor() {
    this.conversations = new Map<string, ConversationContext>();
    
    // Set up periodic cleanup of old conversations
    setInterval(() => this.cleanupOldConversations(), 1000 * 60 * 60); // Hourly cleanup
    logger.info('Conversation service initialized with hourly cleanup');
  }
  
  /**
   * Get or create a conversation context for a user
   * @param userId User identifier (phone number)
   * @param userName Optional user name
   * @returns Conversation context
   */
  getOrCreateConversation(userId: string, userName?: string): ConversationContext {
    if (!this.conversations.has(userId)) {
      logger.info(`Creating new conversation for user: ${userId}`);
      this.conversations.set(userId, {
        userId,
        userName,
        messages: [],
        lastInteractionTime: new Date(),
        intent: CustomerIntent.UNKNOWN,
        metadata: {},
      });
    } else {
      // Update last interaction time
      const conversation = this.conversations.get(userId)!;
      conversation.lastInteractionTime = new Date();
      
      if (userName && !conversation.userName) {
        logger.debug(`Updating user name for ${userId} to "${userName}"`);
        conversation.userName = userName;
      }
    }
    
    return this.conversations.get(userId)!;
  }
  
  /**
   * Add a user message to the conversation
   * @param userId User identifier
   * @param messageText Message content
   * @returns Updated conversation context
   */
  addUserMessage(userId: string, messageText: string): ConversationContext {
    const conversation = this.getOrCreateConversation(userId);
    
    const message: Message = {
      role: 'user',
      content: messageText,
    };
    
    conversation.messages.push(message);
    conversation.lastInteractionTime = new Date();
    
    logger.debug(`Added user message to conversation ${userId}: "${messageText.substring(0, 50)}..."`);
    
    return conversation;
  }
  
  /**
   * Add an assistant response to the conversation
   * @param userId User identifier
   * @param messageText Assistant response text
   * @param intent Optional detected intent
   * @returns Updated conversation context
   */
  addAssistantMessage(
    userId: string, 
    messageText: string,
    intent?: CustomerIntent
  ): ConversationContext {
    const conversation = this.getOrCreateConversation(userId);
    
    const message: Message = {
      role: 'assistant',
      content: messageText,
    };
    
    conversation.messages.push(message);
    conversation.lastInteractionTime = new Date();
    
    if (intent) {
      conversation.intent = intent;
      logger.debug(`Updated conversation intent for ${userId} to: ${intent}`);
    }
    
    logger.debug(`Added assistant message to conversation ${userId}: "${messageText.substring(0, 50)}..."`);
    
    return conversation;
  }
  
  /**
   * Add function call result to the conversation
   * @param userId User identifier
   * @param functionName Function name
   * @param result Function result
   * @returns Updated conversation context
   */
  addFunctionMessage(
    userId: string,
    functionName: string,
    result: unknown
  ): ConversationContext {
    const conversation = this.getOrCreateConversation(userId);
    
    const message: Message = {
      role: 'function',
      name: functionName,
      content: typeof result === 'string' ? result : JSON.stringify(result),
    };
    
    conversation.messages.push(message);
    conversation.lastInteractionTime = new Date();
    
    logger.debug(`Added function result for ${functionName} to conversation ${userId}`);
    
    return conversation;
  }
  
  /**
   * Update metadata for a conversation
   * @param userId User identifier
   * @param metadata Metadata object to merge
   * @returns Updated conversation context
   */
  updateMetadata(
    userId: string,
    metadata: ConversationMetadata
  ): ConversationContext {
    const conversation = this.getOrCreateConversation(userId);
    
    conversation.metadata = {
      ...conversation.metadata,
      ...metadata,
    };
    
    logger.debug(`Updated metadata for conversation ${userId}`);
    
    return conversation;
  }
  
  /**
   * Clear conversation history for a user
   * @param userId User identifier
   * @returns Empty conversation context
   */
  clearConversation(userId: string): ConversationContext {
    const conversation = this.getOrCreateConversation(userId);
    
    conversation.messages = [];
    conversation.intent = CustomerIntent.UNKNOWN;
    conversation.metadata = {};
    
    logger.info(`Cleared conversation history for user ${userId}`);
    
    return conversation;
  }
  
  /**
   * Clean up old conversations to prevent memory leaks
   */
  private cleanupOldConversations(): void {
    const now = new Date();
    let cleanupCount = 0;
    
    for (const [userId, conversation] of this.conversations.entries()) {
      const age = now.getTime() - conversation.lastInteractionTime.getTime();
      
      if (age > this.maxConversationAge) {
        this.conversations.delete(userId);
        cleanupCount++;
      }
    }
    
    if (cleanupCount > 0) {
      logger.info(`Cleaned up ${cleanupCount} stale conversations`);
    }
  }
}

export default new ConversationService(); 