import { Pinecone, PineconeRecord } from '@pinecone-database/pinecone';
import { OpenAI } from 'openai';
import config from '../config/env';
import {
  KnowledgeDocument,
  KnowledgeQueryOptions,
  KnowledgeQueryResult,
  KnowledgeType
} from '../interfaces/knowledge';
import logger from '../utils/logger';

class KnowledgeService {
  private pinecone: Pinecone;
  private openai: OpenAI;
  private index: any; // Pinecone index

  constructor() {
    // Initialize OpenAI
    this.openai = new OpenAI({
      apiKey: config.openai.apiKey,
    });
    
    // Initialize Pinecone
    this.pinecone = new Pinecone({
      apiKey: config.pinecone.apiKey,
    });
    
    // Get the index
    this.index = this.pinecone.Index(config.pinecone.index);
    
    logger.info('Knowledge service initialized');
  }

  /**
   * Generate an embedding vector for a text string
   * @param text The text to generate an embedding for
   * @returns Promise with the embedding vector
   */
  private async generateEmbedding(text: string): Promise<number[]> {
    try {
      const response = await this.openai.embeddings.create({
        model: config.openai.embeddingModel,
        input: text,
      });
      
      return response.data[0].embedding;
    } catch (error) {
      logger.error('Error generating embedding:', error);
      throw error;
    }
  }

  /**
   * Add a document to the knowledge base
   * @param document The document to add
   * @returns Promise with the document ID
   */
  async addDocument(document: KnowledgeDocument): Promise<string> {
    try {
      // Generate a unique ID if not provided
      const id = document.id || `doc-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`;
      
      // Generate embedding
      const content = `${document.title}\n\n${document.content}`;
      const embedding = await this.generateEmbedding(content);
      
      // Store in Pinecone
      await this.index.upsert([
        {
          id,
          values: embedding,
          metadata: {
            type: document.type,
            title: document.title,
            content: document.content,
            ...document.metadata,
          },
        },
      ]);
      
      logger.info(`Added document to knowledge base: ${document.title} (${id})`);
      return id;
    } catch (error) {
      logger.error('Error adding document to knowledge base:', error);
      throw error;
    }
  }

  /**
   * Update an existing document
   * @param id Document ID
   * @param document Updated document data
   * @returns Promise with success boolean
   */
  async updateDocument(id: string, document: Partial<KnowledgeDocument>): Promise<boolean> {
    try {
      // Get the existing document to merge with updates
      const existingDoc = await this.index.fetch([id]);
      
      if (!existingDoc || !existingDoc.records || !existingDoc.records[id]) {
        logger.warn(`Document not found for update: ${id}`);
        return false;
      }
      
      // Merge new data with existing data
      const updatedDocument = {
        type: document.type || existingDoc.records[id].metadata.type,
        title: document.title || existingDoc.records[id].metadata.title,
        content: document.content || existingDoc.records[id].metadata.content,
        metadata: {
          ...existingDoc.records[id].metadata,
          ...document.metadata,
        },
      };
      
      // Remove duplicated fields from metadata
      if (updatedDocument.metadata) {
        delete updatedDocument.metadata.type;
        delete updatedDocument.metadata.title;
        delete updatedDocument.metadata.content;
      }
      
      // Generate new embedding
      const content = `${updatedDocument.title}\n\n${updatedDocument.content}`;
      const embedding = await this.generateEmbedding(content);
      
      // Update document
      await this.index.upsert([
        {
          id,
          values: embedding,
          metadata: {
            type: updatedDocument.type,
            title: updatedDocument.title,
            content: updatedDocument.content,
            ...updatedDocument.metadata,
          },
        },
      ]);
      
      logger.info(`Updated document in knowledge base: ${updatedDocument.title} (${id})`);
      return true;
    } catch (error) {
      logger.error(`Error updating document in knowledge base (${id}):`, error);
      throw error;
    }
  }

  /**
   * Delete a document from the knowledge base
   * @param id Document ID
   * @returns Promise with success boolean
   */
  async deleteDocument(id: string): Promise<boolean> {
    try {
      await this.index.deleteOne(id);
      logger.info(`Deleted document from knowledge base: ${id}`);
      return true;
    } catch (error) {
      logger.error(`Error deleting document from knowledge base (${id}):`, error);
      throw error;
    }
  }

  /**
   * Query the knowledge base for relevant documents
   * @param query The search query
   * @param options Query options
   * @returns Promise with query results
   */
  async query(
    query: string,
    options?: KnowledgeQueryOptions
  ): Promise<KnowledgeQueryResult[]> {
    try {
      const embedding = await this.generateEmbedding(query);
      const limit = options?.limit || 5;
      const minScore = options?.minScore || 0.5;
      
      // Query Pinecone
      const queryResponse = await this.index.query({
        vector: embedding,
        topK: limit,
        filter: options?.type ? { type: options.type } : undefined,
        includeMetadata: true,
      });
      
      // Format results
      const results: KnowledgeQueryResult[] = [];
      
      for (const match of queryResponse.matches || []) {
        if (match.score && match.score >= minScore) {
          const document = match.metadata;
          
          if (document && document.metadata) {
            delete document.metadata;
          }
          
          results.push({
            document: {
              id: match.id,
              type: document.type as KnowledgeType,
              title: document.title,
              content: document.content,
              metadata: document,
            },
            score: match.score,
          });
        }
      }
      
      logger.info(`Knowledge base query "${query.substring(0, 30)}..." returned ${results.length} results`);
      return results;
    } catch (error) {
      logger.error(`Error querying knowledge base: ${error}`);
      throw error;
    }
  }

  /**
   * Get a document by ID
   * @param id Document ID
   * @returns Promise with the document or null
   */
  async getDocument(id: string): Promise<KnowledgeDocument | null> {
    try {
      const response = await this.index.fetch([id]);
      
      if (!response || !response.records || !response.records[id]) {
        logger.warn(`Document not found: ${id}`);
        return null;
      }
      
      const document = response.records[id].metadata;
      
      if (document && document.metadata) {
        delete document.metadata;
      }
      
      return {
        id,
        type: document.type as KnowledgeType,
        title: document.title,
        content: document.content,
        metadata: document,
      };
    } catch (error) {
      logger.error(`Error getting document from knowledge base (${id}):`, error);
      throw error;
    }
  }

  /**
   * Get all documents of a specific type
   * @param type Document type
   * @returns Promise with documents array
   */
  async getDocumentsByType(type: KnowledgeType): Promise<KnowledgeDocument[]> {
    try {
      // Query Pinecone with metadata filter
      const queryResponse = await this.index.query({
        vector: Array(1536).fill(0), // Use a neutral vector
        topK: 100, // Fetch a larger number
        filter: { type },
        includeMetadata: true,
      });
      
      // Format results
      const documents: KnowledgeDocument[] = [];
      
      for (const match of queryResponse.matches || []) {
        const document = match.metadata;
        
        if (document && document.metadata) {
          delete document.metadata;
        }
        
        documents.push({
          id: match.id,
          type: document.type as KnowledgeType,
          title: document.title,
          content: document.content,
          metadata: document,
        });
      }
      
      logger.info(`Found ${documents.length} documents of type "${type}"`);
      return documents;
    } catch (error) {
      logger.error(`Error getting documents by type (${type}):`, error);
      throw error;
    }
  }
}

export default new KnowledgeService(); 