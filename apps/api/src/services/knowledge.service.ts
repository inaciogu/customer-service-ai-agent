import { Pinecone } from '@pinecone-database/pinecone';
import { OpenAI } from 'openai';
import config from '../config/env';
import {
  KnowledgeDocument,
  KnowledgeQueryOptions,
  KnowledgeQueryResult,
  KnowledgeType,
} from '../interfaces/knowledge';
import logger from '../utils/logger';
import { randomUUID } from 'node:crypto';

export class VectorKnowledgeService {
  private pinecone: Pinecone;
  private openai: OpenAI;
  private index: any; // Pinecone index

  constructor(tenantId: string) {
    if (!tenantId) throw new Error('Establishment is required');
    // Initialize OpenAI
    this.openai = new OpenAI({
      apiKey: config.openai.apiKey,
    });

    // Initialize Pinecone
    this.pinecone = new Pinecone({
      apiKey: config.pinecone.apiKey,
    });

    // Get the index
    this.index = this.pinecone.Index(config.pinecone.index).namespace(`tenant-${tenantId}`);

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
      const id = document.id || randomUUID();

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
  async query(query: string, options?: KnowledgeQueryOptions): Promise<KnowledgeQueryResult[]> {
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

      logger.info(
        `Knowledge base query "${query.substring(0, 30)}..." returned ${results.length} results`,
      );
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

export function getVectorKnowledge(tenantId: string): VectorKnowledgeService {
  return new VectorKnowledgeService(tenantId);
}

import { listDocuments } from '../storage';

// The knowledge base uses tenant-owned documents. Lexical matching keeps retrieval local
// and avoids sharing a vector namespace across establishments.
function words(value: string): Set<string> {
  return new Set(
    value
      .toLocaleLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .split(/[^\p{L}\p{N}]+/u)
      .filter((word) => word.length >= 3),
  );
}

class LocalKnowledgeService {
  constructor(private readonly tenantId: string) {}

  async query(query: string, options?: KnowledgeQueryOptions): Promise<KnowledgeQueryResult[]> {
    if (options?.type && options.type !== KnowledgeType.GENERAL) return [];
    const queryWords = words(query);
    if (!queryWords.size) return [];

    const results = (await listDocuments(this.tenantId))
      .map((document) => {
        const documentWords = words(document.title + ' ' + document.content);
        const matched = [...queryWords].filter((word) => documentWords.has(word)).length;
        return {
          document: { ...document, type: KnowledgeType.GENERAL },
          score: matched / queryWords.size,
        };
      })
      .filter((result) => result.score > 0 && result.score >= (options?.minScore ?? 0))
      .sort((a, b) => b.score - a.score);
    return results.slice(0, Math.max(1, Math.min(options?.limit ?? 5, 20)));
  }
}

function getLocalKnowledge(tenantId: string): LocalKnowledgeService {
  if (!tenantId) throw new Error('Establishment is required');
  return new LocalKnowledgeService(tenantId);
}

export function getKnowledge(tenantId: string) {
  const local = getLocalKnowledge(tenantId);
  return {
    async query(query: string, options?: KnowledgeQueryOptions): Promise<KnowledgeQueryResult[]> {
      const results = await local.query(query, options);
      if (config.openai.apiKey && config.pinecone.apiKey && config.pinecone.index) {
        try {
          const additional = await getVectorKnowledge(tenantId).query(query, options);
          results.push(...additional);
        } catch {
          logger.warn('Optional vector knowledge search unavailable');
        }
      }
      return results.sort((a, b) => b.score - a.score).slice(0, options?.limit ?? 5);
    },
  };
}
