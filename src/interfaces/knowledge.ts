/**
 * Types of business knowledge that can be stored in the vector database
 */
export enum KnowledgeType {
  PRODUCT = 'product',
  SERVICE = 'service',
  POLICY = 'policy',
  FAQ = 'faq',
  LOCATION = 'location',
  HOURS = 'hours',
  CONTACT = 'contact',
  PRICING = 'pricing',
  TEAM = 'team',
  GENERAL = 'general'
}

/**
 * Business knowledge document structure for vector database
 */
export interface KnowledgeDocument {
  id?: string;
  type: KnowledgeType;
  title: string;
  content: string;
  metadata?: {
    category?: string;
    tags?: string[];
    dateAdded?: string;
    lastUpdated?: string;
    author?: string;
    url?: string;
    priority?: number;
    [key: string]: any;
  };
}

/**
 * Query options for knowledge retrieval
 */
export interface KnowledgeQueryOptions {
  type?: KnowledgeType;
  limit?: number;
  categories?: string[];
  tags?: string[];
  minScore?: number;
  includeMetadata?: boolean;
}

/**
 * Query result from knowledge database
 */
export interface KnowledgeQueryResult {
  document: KnowledgeDocument;
  score: number;
}

/**
 * Configuration for knowledge service
 */
export interface KnowledgeServiceConfig {
  pineconeApiKey: string;
  pineconeEnvironment: string;
  pineconeIndex: string;
  namespace: string;
} 