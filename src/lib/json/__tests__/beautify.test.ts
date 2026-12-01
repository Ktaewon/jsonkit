import { describe, it, expect } from 'vitest';
import { formatJson, getJsonErrorLocation, minifyAndEscapeJson, minifyJson } from '../beautify';

describe('formatJson', () => {
  it('빈 문자열을 처리해야 함', () => {
    const result = formatJson('');
    expect(result.success).toBe(true);
    expect(result.result).toBe('');
  });

  it('공백만 있는 문자열을 처리해야 함', () => {
    const result = formatJson('   ');
    expect(result.success).toBe(true);
    expect(result.result).toBe('');
  });

  it('유효한 JSON을 포맷해야 함', () => {
    const result = formatJson('{"name":"test","value":123}');
    expect(result.success).toBe(true);
    expect(result.result).toBe('{\n  "name": "test",\n  "value": 123\n}');
  });

  it('커스텀 스페이스로 포맷해야 함', () => {
    const result = formatJson('{"a":1}', 4);
    expect(result.success).toBe(true);
    expect(result.result).toBe('{\n    "a": 1\n}');
  });

  it('배열을 포맷해야 함', () => {
    const result = formatJson('[1,2,3]');
    expect(result.success).toBe(true);
    expect(result.result).toBe('[\n  1,\n  2,\n  3\n]');
  });

  it('중첩된 객체를 포맷해야 함', () => {
    const result = formatJson('{"outer":{"inner":"value"}}');
    expect(result.success).toBe(true);
    expect(result.result).toContain('"outer"');
    expect(result.result).toContain('"inner"');
  });

  it('유효하지 않은 JSON에 대해 에러를 반환해야 함', () => {
    const result = formatJson('{invalid}');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
    expect(result.result).toBe('{invalid}');
  });

  it('trailing comma가 있는 JSON에 대해 에러를 반환해야 함', () => {
    const result = formatJson('{"a":1,}');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});

describe('minifyJson', () => {
  it('빈 문자열을 처리해야 함', () => {
    const result = minifyJson('');
    expect(result.success).toBe(true);
    expect(result.result).toBe('');
  });

  it('포맷된 JSON을 압축해야 함', () => {
    const input = `{
  "name": "test",
  "value": 123
}`;
    const result = minifyJson(input);
    expect(result.success).toBe(true);
    expect(result.result).toBe('{"name":"test","value":123}');
  });

  it('배열을 압축해야 함', () => {
    const input = `[
  1,
  2,
  3
]`;
    const result = minifyJson(input);
    expect(result.success).toBe(true);
    expect(result.result).toBe('[1,2,3]');
  });

  it('유효하지 않은 JSON에 대해 에러를 반환해야 함', () => {
    const result = minifyJson('not valid json');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});

describe('formatJson 옵션', () => {
  it('탭 들여쓰기를 지원해야 함', () => {
    expect(formatJson('{"a":1}', 'tab').result).toBe('{\n\t"a": 1\n}');
  });

  it('키를 모든 깊이에서 정렬하고 배열 순서는 유지해야 함', () => {
    const result = formatJson('{"b":1,"a":{"d":[{"z":1,"y":2}],"c":2}}', 2, { sortKeys: true });
    expect(JSON.parse(result.result)).toEqual({ a: { c: 2, d: [{ y: 2, z: 1 }] }, b: 1 });
    expect(result.result.indexOf('"a"')).toBeLessThan(result.result.indexOf('"b"'));
    expect(result.result.indexOf('"y"')).toBeLessThan(result.result.indexOf('"z"'));
  });

  it('압축할 때도 키를 정렬할 수 있어야 함', () => {
    expect(minifyJson('{"b":1,"a":2}', { sortKeys: true }).result).toBe('{"a":2,"b":1}');
  });
});

describe('sortKeysDeep via formatJson', () => {
  it('__proto__ 키를 데이터로 유지해야 함', () => {
    const out = formatJson('{"b":1,"__proto__":{"x":1},"a":2}', 2, { sortKeys: true });
    expect(out.result).toContain('"__proto__": {');
    expect(out.result.indexOf('"__proto__"')).toBeLessThan(out.result.indexOf('"a"'));
  });
});

describe('minifyAndEscapeJson', () => {
  it('압축한 JSON을 이스케이프된 문자열로 감싸야 함', () => {
    expect(minifyAndEscapeJson('{ "a": "x" }').result).toBe('"{\\"a\\":\\"x\\"}"');
  });

  it('잘못된 JSON이면 실패해야 함', () => {
    expect(minifyAndEscapeJson('{a}').success).toBe(false);
  });
});

describe('getJsonErrorLocation', () => {
  it('줄/열이 있는 메시지를 해석해야 함', () => {
    const msg = "Expected ',' or '}' after property value in JSON at position 12 (line 2 column 3)";
    expect(getJsonErrorLocation('', msg)).toEqual({ line: 2, column: 3 });
  });

  it('위치만 있는 메시지는 입력에서 줄/열을 계산해야 함', () => {
    const input = '{\n  "a": 1,\n}';
    expect(getJsonErrorLocation(input, 'Unexpected token } in JSON at position 12')).toEqual({
      line: 3,
      column: 1,
    });
  });

  it('실제 JSON.parse 오류에서 위치를 찾아야 함', () => {
    const input = '{\n  "a": 1,\n}';
    expect.assertions(1);
    try {
      JSON.parse(input);
    } catch (e) {
      const loc = getJsonErrorLocation(input, (e as Error).message);
      expect(loc?.line).toBe(3);
    }
  });

  it('메시지에 인용된 입력 속 숫자를 위치로 오인하지 않아야 함', () => {
    const msg = `Unexpected token 'x', "xposition 3 line 2 column 3" is not valid JSON`;
    expect(getJsonErrorLocation('xposition 3 line 2 column 3', msg)).toBeNull();
  });

  it('위치 정보가 없으면 null이어야 함', () => {
    expect(getJsonErrorLocation('x', 'Unexpected end of JSON input')).toBeNull();
  });
});

describe('숫자/문자열 원문 보존', () => {
  const cases: [string, string][] = [
    ['int64-max', '9223372036854775807'],
    ['1e400', '1e400'],
    ['decimal', '0.1000000000000000055'],
    ['-0', '-0'],
    ['1.0', '1.0'],
    ['1E2', '1E2'],
    ['trailing zeros', '1.2300'],
    ['MAX_SAFE+2', '9007199254740993'],
    ['negative exponent', '-1.5e-10'],
    ['exponent with plus', '2E+308'],
  ];

  it.each(cases)('minifyJson은 %s 숫자 원문을 유지해야 함', (_, num) => {
    expect(minifyJson(`{ "x" : ${num} }`)).toEqual({ success: true, result: `{"x":${num}}` });
  });

  it.each(cases)('formatJson은 %s 숫자 원문을 유지해야 함', (_, num) => {
    expect(formatJson(`{"x":${num}}`)).toEqual({ success: true, result: `{\n  "x": ${num}\n}` });
  });

  it.each(cases)('최상위 %s 숫자도 그대로여야 함', (_, num) => {
    expect(minifyJson(` ${num} `).result).toBe(num);
    expect(formatJson(`\n${num}\n`).result).toBe(num);
  });

  it('원래 표에 있는 int64-max 객체를 그대로 압축/포맷해야 함', () => {
    const input = '{"id":9223372036854775807}';
    expect(minifyJson(input).result).toBe('{"id":9223372036854775807}');
    expect(formatJson(input).result).toBe('{\n  "id": 9223372036854775807\n}');
  });

  it('중첩된 객체와 배열 안의 숫자를 유지해야 함', () => {
    const input =
      '{"a":[1.0,-0,{"b":9223372036854775807,"c":[1e400,[0.1000000000000000055]]}],"d":{"e":1E2}}';
    expect(minifyJson(input).result).toBe(input);
    expect(formatJson(input).result).toBe(
      [
        '{',
        '  "a": [',
        '    1.0,',
        '    -0,',
        '    {',
        '      "b": 9223372036854775807,',
        '      "c": [',
        '        1e400,',
        '        [',
        '          0.1000000000000000055',
        '        ]',
        '      ]',
        '    }',
        '  ],',
        '  "d": {',
        '    "e": 1E2',
        '  }',
        '}',
      ].join('\n')
    );
    expect(minifyJson(formatJson(input, 'tab').result).result).toBe(input);
  });

  it('JSON.stringify와 같은 레이아웃이어야 함 (빈 객체/배열, 들여쓰기)', () => {
    const input = '{"a":{},"b":[],"c":[{}, []],"d":"x","e":true,"f":null,"g":false}';
    const value = JSON.parse(input);
    for (const indent of [2, 4, 'tab'] as const) {
      expect(formatJson(input, indent).result).toBe(
        JSON.stringify(value, null, indent === 'tab' ? '\t' : indent)
      );
    }
    expect(minifyJson(input).result).toBe(JSON.stringify(value));
  });

  it('sortKeys와 큰 정수를 함께 써도 값이 보존돼야 함', () => {
    const input = '{"z":9223372036854775807,"a":{"y":1.2300,"b":[{"d":-0,"c":1e400}]}}';
    expect(minifyJson(input, { sortKeys: true }).result).toBe(
      '{"a":{"b":[{"c":1e400,"d":-0}],"y":1.2300},"z":9223372036854775807}'
    );
    expect(formatJson(input, 2, { sortKeys: true }).result).toContain(
      '"z": 9223372036854775807\n}'
    );
  });

  it('minifyAndEscapeJson은 int64-max 원문을 유지해야 함', () => {
    expect(minifyAndEscapeJson('{ "id": 9223372036854775807 }').result).toBe(
      '"{\\"id\\":9223372036854775807}"'
    );
  });

  it('문자열 이스케이프 원문과 키 순서를 유지해야 함', () => {
    const input = '{"z":"caf\\u00e9 \\/ \\"q\\"","a":"\\ud83d\\ude00","m":"x,y:{}[]"}';
    expect(minifyJson(input).result).toBe(input);
    expect(formatJson(input).result).toBe(
      '{\n  "z": "caf\\u00e9 \\/ \\"q\\"",\n  "a": "\\ud83d\\ude00",\n  "m": "x,y:{}[]"\n}'
    );
  });

  it('이스케이프된 키도 디코딩된 값 기준으로 정렬해야 함', () => {
    // "b" is "b", so it sorts between "a" and "c"
    expect(minifyJson('{"c":1,"\\u0062":2,"a":3}', { sortKeys: true }).result).toBe(
      '{"a":3,"\\u0062":2,"c":1}'
    );
  });

  it('주석이나 trailing comma가 있으면 여전히 실패해야 함', () => {
    expect(minifyJson('{"a":1 // c\n}').success).toBe(false);
    expect(minifyJson('[1,2,]').success).toBe(false);
    expect(formatJson('{"a":01}').success).toBe(false);
    expect(formatJson('{"a":1}{"b":2}').success).toBe(false);
  });

  it('실패 시 JSON.parse 메시지를 그대로 써서 위치를 찾을 수 있어야 함', () => {
    const input = '{\n  "a": 1,\n}';
    const result = formatJson(input);
    let expected = '';
    try {
      JSON.parse(input);
    } catch (e) {
      expected = (e as Error).message;
    }
    expect(result.error).toBe(expected);
    expect(getJsonErrorLocation(input, result.error!)?.line).toBe(3);
  });
});
