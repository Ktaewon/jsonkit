import { describe, it, expect } from 'vitest';
import { validateJsonSchema, getExampleData, getExampleSchema } from '../schema';

const big = '9223372036854775807';

describe('validateJsonSchema', () => {
  it('예제 데이터는 예제 스키마에 맞아야 함', () => {
    const result = validateJsonSchema(getExampleData(), getExampleSchema());
    expect(result).toEqual({ success: true, isValid: true, errors: [] });
  });

  it('입력이 비면 실패', () => {
    expect(validateJsonSchema('', '{}').success).toBe(false);
  });

  it('잘못된 JSON은 JSON.parse 메시지로 실패', () => {
    const result = validateJsonSchema('{bad}', '{}');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });

  it('안전한 숫자는 Ajv 결과 그대로', () => {
    const result = validateJsonSchema(
      '{"age":-1,"n":"x"}',
      '{"type":"object","properties":{"age":{"type":"integer","minimum":0},"n":{"type":"number"}}}'
    );
    expect(result.isValid).toBe(false);
    expect(result.errors).toEqual([
      { path: '/age', message: 'must be >= 0', keyword: 'minimum' },
      { path: '/n', message: 'must be number', keyword: 'type' },
    ]);
  });
});

describe('validateJsonSchema: MAX_SAFE_INTEGER 밖의 정수 (BigInt 비교)', () => {
  const schemaFor = (keywords: string) =>
    `{"type":"object","properties":{"id":{"type":"integer",${keywords}}}}`;

  it('type: integer 는 int64-max 를 통과시켜야 함', () => {
    expect(validateJsonSchema(`{"id":${big}}`, schemaFor('"minimum":0')).isValid).toBe(true);
  });

  it('const 는 반올림하면 같아지는 다른 정수를 거부해야 함', () => {
    // both round to 9223372036854775808 as doubles; Ajv alone would accept
    expect(validateJsonSchema(`{"id":${big}}`, schemaFor(`"const":${big}`)).isValid).toBe(true);
    const result = validateJsonSchema('{"id":9223372036854775806}', schemaFor(`"const":${big}`));
    expect(result.isValid).toBe(false);
    expect(result.errors).toEqual([
      { path: '/id', message: 'must be equal to constant', keyword: 'const' },
    ]);
  });

  it('enum 도 정확히 비교해야 함', () => {
    const schema = schemaFor(`"enum":[1,${big}]`);
    expect(validateJsonSchema(`{"id":${big}}`, schema).isValid).toBe(true);
    expect(validateJsonSchema('{"id":9223372036854775806}', schema).isValid).toBe(false);
    expect(validateJsonSchema('{"id":1}', schema).isValid).toBe(true);
  });

  it('maximum 은 원문 숫자로 비교하고 메시지에도 원문을 써야 함', () => {
    const schema = schemaFor('"maximum":9007199254740992');
    expect(validateJsonSchema('{"id":9007199254740992}', schema).isValid).toBe(true);
    // 9007199254740993 rounds to 9007199254740992, so Ajv alone would accept it
    expect(validateJsonSchema('{"id":9007199254740993}', schema).errors).toEqual([
      { path: '/id', message: 'must be <= 9007199254740992', keyword: 'maximum' },
    ]);
  });

  it('exclusiveMaximum 의 반올림 오탐(거짓 실패)을 없애야 함', () => {
    // 9007199254740992 < 9007199254740993, but both are 9007199254740992 as doubles
    const schema = schemaFor('"exclusiveMaximum":9007199254740993');
    expect(validateJsonSchema('{"id":9007199254740992}', schema)).toEqual({
      success: true,
      isValid: true,
      errors: [],
    });
    expect(validateJsonSchema('{"id":9007199254740993}', schema).errors).toEqual([
      { path: '/id', message: 'must be < 9007199254740993', keyword: 'exclusiveMaximum' },
    ]);
  });

  it('$defs / items 안의 서브스키마도 처리해야 함', () => {
    const schema = `{"type":"array","items":{"$ref":"#/$defs/id"},"$defs":{"id":{"const":${big}}}}`;
    expect(validateJsonSchema(`[${big}]`, schema).isValid).toBe(true);
    const result = validateJsonSchema(`[${big},9223372036854775806]`, schema);
    expect(result.errors).toEqual([
      { path: '/1', message: 'must be equal to constant', keyword: 'const' },
    ]);
  });

  it('const 로 쓴 객체 안의 키 이름은 키워드로 취급하지 않아야 함', () => {
    const schema = `{"const":{"maximum":1}}`;
    expect(validateJsonSchema('{"maximum":1}', schema).isValid).toBe(true);
    expect(validateJsonSchema('{"maximum":2}', schema).isValid).toBe(false);
  });
});
