import { parseAIJson } from '../services/aiClient';

describe('parseAIJson', () => {
  it('parses plain JSON', () => expect(parseAIJson('{"a":1}')).toEqual({ a: 1 }));
  it('parses fenced JSON with prose', () =>
    expect(parseAIJson('Here you go:\n```json\n{"score": 80, "insights": ["x"]}\n```')).toEqual({ score: 80, insights: ['x'] }));
  it('parses arrays', () => expect(parseAIJson('["a","b"]')).toEqual(['a', 'b']));
  it('throws when there is no JSON', () => expect(() => parseAIJson('no json')).toThrow());
});
