import { Request, Response } from 'express';
import { getVectorKnowledge } from '../services/knowledge.service';
import { KnowledgeType } from '../interfaces/knowledge';
import logger from '../utils/logger';

class KnowledgeController {
  /**
   * Add a new document to the knowledge base
   * @param req Express request
   * @param res Express response
   */
  async addDocument(req: Request, res: Response): Promise<void> {
    try {
      const { title, content, type, metadata } = req.body;
      
      // Validate required fields
      if (!title || !content || !type) {
        res.status(400).json({
          success: false,
          message: 'Title, content, and type are required',
        });
        return;
      }
      
      // Validate type
      if (!Object.values(KnowledgeType).includes(type)) {
        res.status(400).json({
          success: false,
          message: `Invalid document type. Must be one of: ${Object.values(KnowledgeType).join(', ')}`,
        });
        return;
      }
      
      // Create document
      const documentId = await getVectorKnowledge(res.locals.tenantId).addDocument({
        title,
        content,
        type,
        metadata,
      });
      
      res.status(201).json({
        success: true,
        documentId,
        message: 'Document added successfully',
      });
    } catch (error) {
      logger.error('Error adding knowledge document:', error);
      res.status(500).json({
        success: false,
        message: 'Failed to add document to knowledge base',
      });
    }
  }

  /**
   * Get a document by ID
   * @param req Express request
   * @param res Express response
   */
  async getDocument(req: Request, res: Response): Promise<void> {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      
      if (!id) {
        res.status(400).json({
          success: false,
          message: 'Document ID is required',
        });
        return;
      }
      
      const document = await getVectorKnowledge(res.locals.tenantId).getDocument(id);
      
      if (!document) {
        res.status(404).json({
          success: false,
          message: 'Document not found',
        });
        return;
      }
      
      res.status(200).json({
        success: true,
        document,
      });
    } catch (error) {
      logger.error(`Error getting knowledge document:`, error);
      res.status(500).json({
        success: false,
        message: 'Failed to get document from knowledge base',
      });
    }
  }

  /**
   * Update an existing document
   * @param req Express request
   * @param res Express response
   */
  async updateDocument(req: Request, res: Response): Promise<void> {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      const { title, content, type, metadata } = req.body;
      
      if (!id) {
        res.status(400).json({
          success: false,
          message: 'Document ID is required',
        });
        return;
      }
      
      // Check if document exists
      const existingDocument = await getVectorKnowledge(res.locals.tenantId).getDocument(id);
      
      if (!existingDocument) {
        res.status(404).json({
          success: false,
          message: 'Document not found',
        });
        return;
      }
      
      // Validate type if provided
      if (type && !Object.values(KnowledgeType).includes(type)) {
        res.status(400).json({
          success: false,
          message: `Invalid document type. Must be one of: ${Object.values(KnowledgeType).join(', ')}`,
        });
        return;
      }
      
      // Update document
      const success = await getVectorKnowledge(res.locals.tenantId).updateDocument(id, {
        title,
        content,
        type: type as KnowledgeType,
        metadata,
      });
      
      if (!success) {
        res.status(500).json({
          success: false,
          message: 'Failed to update document',
        });
        return;
      }
      
      res.status(200).json({
        success: true,
        message: 'Document updated successfully',
      });
    } catch (error) {
      logger.error(`Error updating knowledge document:`, error);
      res.status(500).json({
        success: false,
        message: 'Failed to update document in knowledge base',
      });
    }
  }

  /**
   * Delete a document
   * @param req Express request
   * @param res Express response
   */
  async deleteDocument(req: Request, res: Response): Promise<void> {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id : '';
      
      if (!id) {
        res.status(400).json({
          success: false,
          message: 'Document ID is required',
        });
        return;
      }
      
      // Check if document exists
      const existingDocument = await getVectorKnowledge(res.locals.tenantId).getDocument(id);
      
      if (!existingDocument) {
        res.status(404).json({
          success: false,
          message: 'Document not found',
        });
        return;
      }
      
      // Delete document
      const success = await getVectorKnowledge(res.locals.tenantId).deleteDocument(id);
      
      if (!success) {
        res.status(500).json({
          success: false,
          message: 'Failed to delete document',
        });
        return;
      }
      
      res.status(200).json({
        success: true,
        message: 'Document deleted successfully',
      });
    } catch (error) {
      logger.error(`Error deleting knowledge document:`, error);
      res.status(500).json({
        success: false,
        message: 'Failed to delete document from knowledge base',
      });
    }
  }

  /**
   * Search the knowledge base
   * @param req Express request
   * @param res Express response
   */
  async searchKnowledge(req: Request, res: Response): Promise<void> {
    try {
      const { query, type, limit = 5, minScore = 0.5 } = req.query;
      
      if (!query) {
        res.status(400).json({
          success: false,
          message: 'Search query is required',
        });
        return;
      }
      
      // Validate type if provided
      if (type && !Object.values(KnowledgeType).includes(type as KnowledgeType)) {
        res.status(400).json({
          success: false,
          message: `Invalid document type. Must be one of: ${Object.values(KnowledgeType).join(', ')}`,
        });
        return;
      }
      
      // Search knowledge base
      const results = await getVectorKnowledge(res.locals.tenantId).query(
        query as string,
        {
          type: type as KnowledgeType | undefined,
          limit: limit ? parseInt(limit as string, 10) : undefined,
          minScore: minScore ? parseFloat(minScore as string) : undefined,
        }
      );
      
      res.status(200).json({
        success: true,
        results,
      });
    } catch (error) {
      logger.error(`Error searching knowledge base:`, error);
      res.status(500).json({
        success: false,
        message: 'Failed to search knowledge base',
      });
    }
  }

  /**
   * Get all documents of a specific type
   * @param req Express request
   * @param res Express response
   */
  async getDocumentsByType(req: Request, res: Response): Promise<void> {
    try {
      const type = typeof req.params.type === 'string' ? req.params.type : '';
      
      if (!type) {
        res.status(400).json({
          success: false,
          message: 'Document type is required',
        });
        return;
      }
      
      // Validate type
      if (!Object.values(KnowledgeType).includes(type as KnowledgeType)) {
        res.status(400).json({
          success: false,
          message: `Invalid document type. Must be one of: ${Object.values(KnowledgeType).join(', ')}`,
        });
        return;
      }
      
      // Get documents
      const documents = await getVectorKnowledge(res.locals.tenantId).getDocumentsByType(type as KnowledgeType);
      
      res.status(200).json({
        success: true,
        documents,
      });
    } catch (error) {
      logger.error(`Error getting knowledge documents by type:`, error);
      res.status(500).json({
        success: false,
        message: 'Failed to get documents from knowledge base',
      });
    }
  }
}

export default new KnowledgeController(); 