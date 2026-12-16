import { validatePartialUpdate, contactValidationSchema } from '../utils/validation';

describe('validatePartialUpdate', () => {
  it('accepts a partial contact update without name/email', () => {
    expect(validatePartialUpdate({ phone: '+1 555 0100', title: 'VP Sales' }, contactValidationSchema).isValid).toBe(true);
  });
  it('still rejects an explicit empty name or a bad email', () => {
    expect(validatePartialUpdate({ name: '' }, contactValidationSchema).isValid).toBe(false);
    expect(validatePartialUpdate({ email: 'nope' }, contactValidationSchema).isValid).toBe(false);
  });
  it('rejects values that break a field rule (too long, bad url)', () => {
    expect(validatePartialUpdate({ company: 'x'.repeat(101) }, contactValidationSchema).isValid).toBe(false);
    expect(validatePartialUpdate({ linkedin: 'not a url' }, contactValidationSchema).isValid).toBe(false);
  });
  it('ignores unknown fields and rejects non-objects', () => {
    expect(validatePartialUpdate({ aiScore: 80 }, contactValidationSchema).isValid).toBe(true);
    expect(validatePartialUpdate(null, contactValidationSchema).isValid).toBe(false);
  });
});
