import express from 'express';
import knowledgeController from '../controllers/knowledge.controller';
import authenticateMiddleware from '../middleware/authenticate';

const router = express.Router();

// Apply authentication middleware to all knowledge routes
router.use(authenticateMiddleware);

// Knowledge base CRUD operations
router.post('/documents', knowledgeController.addDocument);
router.get('/documents/:id', knowledgeController.getDocument);
router.put('/documents/:id', knowledgeController.updateDocument);
router.delete('/documents/:id', knowledgeController.deleteDocument);

// Knowledge base search
router.get('/search', knowledgeController.searchKnowledge);

// Get documents by type
router.get('/types/:type', knowledgeController.getDocumentsByType);

export default router; 