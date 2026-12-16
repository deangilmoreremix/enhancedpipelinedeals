const composeEmail = jest.fn();
const analyzeContact = jest.fn();
jest.mock('../services/aiFeatures', () => ({ composeEmail: (...a: unknown[]) => composeEmail(...a), analyzeContact: (...a: unknown[]) => analyzeContact(...a) }));
jest.mock('../services/aiGatewayService', () => ({ getAIGatewayService: () => ({}) }));

import { EnhancedOpenAIService } from '../services/enhancedOpenAIService';

const contact: any = { id: 'c1', name: 'Sarah Johnson', company: 'TechCorp', title: 'CTO', email: 's@techcorp.com' };

describe('card Email AI uses the strict email_compose task', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns subject + body from email_compose with the contact record and goal', async () => {
    composeEmail.mockResolvedValue({ subject: 'Next steps', body: 'Hi Sarah,\n\nThanks for the demo.' });
    const out = await new EnhancedOpenAIService().generateEmail(contact, 'post-demo follow-up');
    expect(out).toBe('Subject: Next steps\n\nHi Sarah,\n\nThanks for the demo.');
    expect(composeEmail).toHaveBeenCalledWith({ contactId: 'c1', record: contact }, { goal: 'post-demo follow-up', tone: 'professional' });
  });

  it('propagates failures instead of substituting a canned email', async () => {
    composeEmail.mockRejectedValue(new Error('gateway down'));
    await expect(new EnhancedOpenAIService().generateEmail(contact)).rejects.toThrow('gateway down');
  });
});
