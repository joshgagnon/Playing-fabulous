import { describe, expect, it } from 'vitest';
import { joinBody, limitSchema, saveBody, slotSchema, submitBody } from '../src/validation';
describe('input schemas',()=>{
  it('rejects HTML delimiters, controls and injected fields in names',()=>{
    for(const displayName of ['<img>','hello\nworld','\u202Etest','']) expect(joinBody.safeParse({displayName}).success).toBe(false);
    expect(joinBody.parse({displayName:'  Josh  '}).displayName).toBe('Josh');
    expect(joinBody.safeParse({displayName:'Josh',role:'admin'}).success).toBe(false);
  });
  it('rejects noninteger or nonfinite scores',()=>{
    const sessionId=crypto.randomUUID();
    for(const score of [NaN,Infinity,0.5,1e13,'10']) expect(submitBody.safeParse({sessionId,score}).success).toBe(false);
  });
  it('bounds save slots, versions and list limits',()=>{
    expect(slotSchema.parse('4')).toBe(4);
    expect(slotSchema.safeParse('04').success).toBe(false);
    expect(limitSchema.safeParse('101').success).toBe(false);
    expect(limitSchema.parse('100')).toBe(100);
    expect(saveBody.safeParse({expectedVersion:-1,data:{}}).success).toBe(false);
  });
});
