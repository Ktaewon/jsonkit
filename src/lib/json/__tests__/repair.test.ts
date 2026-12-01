import { describe, it, expect } from 'vitest';
import { repairJson } from '../repair';

describe('repairJson', () => {
  it('빈 입력은 그대로 성공', () => {
    expect(repairJson('  ')).toEqual({ success: true, result: '', wasRepaired: false });
  });

  it('이미 유효한 JSON은 들여쓰기만 해야 함', () => {
    expect(repairJson('{"a":1,"b":[true,null]}')).toEqual({
      success: true,
      result: '{\n  "a": 1,\n  "b": [\n    true,\n    null\n  ]\n}',
      wasRepaired: false,
    });
  });

  it('유효한 JSON의 큰 정수와 특수 숫자 원문을 유지해야 함', () => {
    const input = '{"id":9223372036854775807,"n":[1e400,-0,1.0,1E2,0.1000000000000000055]}';
    const result = repairJson(input);
    expect(result.success).toBe(true);
    expect(result.wasRepaired).toBe(false);
    expect(result.result).toBe(
      [
        '{',
        '  "id": 9223372036854775807,',
        '  "n": [',
        '    1e400,',
        '    -0,',
        '    1.0,',
        '    1E2,',
        '    0.1000000000000000055',
        '  ]',
        '}',
      ].join('\n')
    );
  });

  it('유효한 JSON의 중복 키와 \\u 이스케이프를 유지해야 함', () => {
    const result = repairJson('{"a":1,"a":"caf\\u00e9"}');
    expect(result.wasRepaired).toBe(false);
    expect(result.result).toBe('{\n  "a": 1,\n  "a": "caf\\u00e9"\n}');
  });

  it('고친 결과도 JSON.parse 없이 원문 숫자를 유지해야 함', () => {
    const result = repairJson(
      "{id: 9223372036854775807, 'big': 9007199254740993, x: 1e400, z: -0, f: 1.0, // note\n}"
    );
    expect(result.success).toBe(true);
    expect(result.wasRepaired).toBe(true);
    expect(result.result).toBe(
      [
        '{',
        '  "id": 9223372036854775807,',
        '  "big": 9007199254740993,',
        '  "x": 1e400,',
        '  "z": -0,',
        '  "f": 1.0',
        '}',
      ].join('\n')
    );
  });

  it('trailing comma, 작은따옴표, 주석을 고쳐야 함', () => {
    const result = repairJson("{'a': 1, /* c */ 'b': [1, 2,],}");
    expect(result).toEqual({
      success: true,
      result: '{\n  "a": 1,\n  "b": [\n    1,\n    2\n  ]\n}',
      wasRepaired: true,
    });
  });

  it('jsonrepair가 바꾸는 숫자는 그 결과를 그대로 씀 (repairer의 한계)', () => {
    // documented limitation: jsonrepair completes `2.` to `2.0` and turns `00012` into a string
    expect(repairJson('[2., 00012,]').result).toBe('[\n  2.0,\n  "00012"\n]');
  });

  it('고칠 수 없으면 실패하고 입력을 돌려줘야 함', () => {
    const result = repairJson('[.5]'); // jsonrepair returns "[.5]", still invalid
    expect(result.success).toBe(false);
    expect(result.result).toBe('[.5]');
    expect(result.error).toBeDefined();
  });
});
