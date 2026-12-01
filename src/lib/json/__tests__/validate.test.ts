import { describe, it, expect } from 'vitest';
import { validateJson } from '../validate';

describe('validateJson', () => {
  it('빈 문자열은 유효함', () => {
    const result = validateJson('');
    expect(result.isValid).toBe(true);
  });

  it('공백만 있는 문자열은 유효함', () => {
    const result = validateJson('   ');
    expect(result.isValid).toBe(true);
  });

  it('유효한 JSON 객체를 검증해야 함', () => {
    const result = validateJson('{"name": "test"}');
    expect(result.isValid).toBe(true);
    expect(result.formatted).toBeDefined();
  });

  it('유효한 JSON 배열을 검증해야 함', () => {
    const result = validateJson('[1, 2, 3]');
    expect(result.isValid).toBe(true);
  });

  it('유효한 프리미티브 값을 검증해야 함', () => {
    expect(validateJson('"string"').isValid).toBe(true);
    expect(validateJson('123').isValid).toBe(true);
    expect(validateJson('true').isValid).toBe(true);
    expect(validateJson('false').isValid).toBe(true);
    expect(validateJson('null').isValid).toBe(true);
  });

  it('유효하지 않은 JSON에 대해 에러를 반환해야 함', () => {
    const result = validateJson('{invalid}');
    expect(result.isValid).toBe(false);
    expect(result.error).toBeDefined();
    expect(result.error?.message).toBeDefined();
  });

  it('trailing comma에 대해 에러를 반환해야 함', () => {
    const result = validateJson('{"a": 1,}');
    expect(result.isValid).toBe(false);
    expect(result.error).toBeDefined();
  });

  it('작은따옴표에 대해 에러를 반환해야 함', () => {
    const result = validateJson("{'key': 'value'}");
    expect(result.isValid).toBe(false);
    expect(result.error).toBeDefined();
  });

  it('에러 메시지에서 줄 번호를 추출해야 함', () => {
    const multiLineInvalid = `{
  "valid": true,
  invalid
}`;
    const result = validateJson(multiLineInvalid);
    expect(result.isValid).toBe(false);
    expect(result.error?.line).toBeDefined();
  });
});

describe('validateJson formatted: 숫자/문자열 원문 보존', () => {
  const numbers = [
    '9223372036854775807',
    '9007199254740993',
    '1e400',
    '0.1000000000000000055',
    '-0',
    '1.0',
    '1E2',
    '1.2300',
    '-1.5e-10',
  ];

  it.each(numbers)('%s 를 그대로 들여쓰기만 해야 함', (num) => {
    const result = validateJson(`{"x":${num},"a":[${num}]}`);
    expect(result.isValid).toBe(true);
    expect(result.formatted).toBe(`{\n  "x": ${num},\n  "a": [\n    ${num}\n  ]\n}`);
  });

  it('최상위 숫자도 원문 그대로여야 함', () => {
    expect(validateJson(' 9223372036854775807 ').formatted).toBe('9223372036854775807');
  });

  it('문자열 이스케이프를 유지해야 함', () => {
    expect(validateJson('{"s":"caf\\u00e9 \\/"}').formatted).toBe('{\n  "s": "caf\\u00e9 \\/"\n}');
  });

  it('안전한 값은 JSON.stringify(…, null, 2) 와 같은 레이아웃이어야 함', () => {
    const input = '{"name":"test","n":[1,2.5,true,null],"o":{}}';
    expect(validateJson(input).formatted).toBe(JSON.stringify(JSON.parse(input), null, 2));
  });

  it('중복 키는 여전히 유효하지 않음 (jsonlint)', () => {
    const result = validateJson('{"a":1,"a":2}');
    expect(result.isValid).toBe(false);
    expect(result.formatted).toBeUndefined();
  });
});
