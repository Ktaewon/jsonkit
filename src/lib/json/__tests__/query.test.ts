import { describe, it, expect } from 'vitest';
import { queryJson } from '../query';

describe('queryJson', () => {
  it('빈 입력', () => {
    expect(queryJson('  ', '$')).toEqual({ success: true, result: '', count: 0 });
  });

  it('안전한 값은 JSON.stringify(results, null, 2) 와 같아야 함', () => {
    const json = '{"store":{"book":[{"t":"a","p":8.95},{"t":"b","p":12}]}}';
    const result = queryJson(json, '$.store.book[*].p');
    expect(result).toEqual({
      success: true,
      result: JSON.stringify([8.95, 12], null, 2),
      count: 2,
    });
  });

  it('$.id 는 int64-max 원문을 그대로 돌려줘야 함', () => {
    const result = queryJson('{"id":9223372036854775807}', '$.id');
    expect(result.result).toBe('[\n  9223372036854775807\n]');
    expect(result.count).toBe(1);
  });

  it('배열/객체 결과 안의 숫자 원문을 유지해야 함', () => {
    const json = '{"a":[9223372036854775807,1.0,-0,1e400,{"x":9007199254740993,"y":1E2}]}';
    expect(queryJson(json, '$.a[*]').result).toBe(
      [
        '[',
        '  9223372036854775807,',
        '  1.0,',
        '  -0,',
        '  1e400,',
        '  {',
        '    "x": 9007199254740993,',
        '    "y": 1E2',
        '  }',
        ']',
      ].join('\n')
    );
    expect(queryJson(json, '$..x').result).toBe('[\n  9007199254740993\n]');
    expect(queryJson(json, '$').result).toContain('"a": [\n      9223372036854775807,');
  });

  it('필터는 JS 숫자로 비교하지만 선택된 값은 원문으로 출력', () => {
    const json = '[{"n":10},{"n":9223372036854775807},{"n":3}]';
    const result = queryJson(json, '$[?(@.n > 5)].n');
    expect(result.result).toBe('[\n  10,\n  9223372036854775807\n]');
  });

  it('~ (속성 이름) 결과는 이름 그대로여야 함', () => {
    expect(queryJson('{"a":1.0,"b":2}', '$.*~').result).toBe('[\n  "a",\n  "b"\n]');
    expect(queryJson('[1.0,1.0]', '$.*~').result).toBe('[\n  0,\n  1\n]');
  });

  it('부모(^) 결과도 원문을 유지해야 함', () => {
    expect(queryJson('{"a":{"b":1.0}}', '$.a.b^').result).toBe('[\n  {\n    "b": 1.0\n  }\n]');
  });

  it('잘못된 JSON은 JSON.parse 메시지로 실패', () => {
    const result = queryJson('{bad}', '$');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});
