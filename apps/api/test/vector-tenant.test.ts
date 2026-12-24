const namespace = jest.fn();
const fetch = jest.fn();
const upsert = jest.fn();
const deleteOne = jest.fn();
const query = jest.fn();
namespace.mockImplementation(() => ({ fetch, upsert, deleteOne, query }));
const index = jest.fn(() => ({ namespace }));
const embeddings = { create: jest.fn().mockResolvedValue({ data: [{ embedding: [0.1, 0.2] }] }) };

jest.mock('@pinecone-database/pinecone', () => ({
  Pinecone: jest.fn().mockImplementation(() => ({ Index: index })),
}));
jest.mock('openai', () => ({ OpenAI: jest.fn().mockImplementation(() => ({ embeddings })) }));
jest.mock('../src/storage', () => ({ listDocuments: jest.fn().mockReturnValue([]) }));
jest.mock('../src/config/env', () => ({
  __esModule: true,
  default: {
    openai: { apiKey: 'test', embeddingModel: 'test' },
    pinecone: { apiKey: 'test', index: 'test' },
  },
}));
jest.mock('../src/utils/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

import { getVectorKnowledge } from '../src/services/knowledge.service';
import { KnowledgeType } from '../src/interfaces/knowledge';

test('all Pinecone actions use the authenticated tenant namespace', async () => {
  fetch.mockResolvedValue({
    records: { a: { metadata: { title: 'Title', content: 'Content', type: 'general' } } },
  });
  query.mockResolvedValue({ matches: [] });
  const a = getVectorKnowledge('a');
  await a.addDocument({ title: 'Title', content: 'Content', type: KnowledgeType.GENERAL });
  await a.getDocument('a');
  await a.updateDocument('a', { title: 'Updated' });
  await a.deleteDocument('a');
  await a.query('Search');
  await a.getDocumentsByType(KnowledgeType.GENERAL);
  expect(namespace).toHaveBeenCalledWith('tenant-a');
  expect(upsert).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(deleteOne).toHaveBeenCalledTimes(1);
  expect(query).toHaveBeenCalledTimes(2);
  getVectorKnowledge('b');
  expect(namespace).toHaveBeenLastCalledWith('tenant-b');
});
