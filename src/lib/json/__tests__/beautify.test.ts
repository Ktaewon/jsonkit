import { describe, it, expect } from 'vitest';
import {
  canUseNativeRoundTrip,
  formatJson,
  getJsonErrorLocation,
  minifyAndEscapeJson,
  minifyJson,
} from '../beautify';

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

describe('canUseNativeRoundTrip (JSON.parse + JSON.stringify 빠른 경로 판정)', () => {
  const safe = [
    '{"id":1,"name":"item1","tags":["a","b"],"n":{"x":1.5}}',
    '[0,-1,9007199254740991,-9007199254740991,0.5,-0.25,123.456,0.000001]',
    '{"s":"line\\nbreak \\"q\\" back\\\\slash \\t\\b\\f\\r","e":"😀 é"}',
    '{"a":true,"b":false,"c":null,"d":{},"e":[]}',
    '"plain"',
    '42',
    ' { "spaced" : [ 1 , 2 ] } ',
  ];
  const unsafe: [string, string][] = [
    ['int64-max', '{"id":9223372036854775807}'],
    ['MAX_SAFE+2', '[9007199254740993]'],
    ['MAX_SAFE+1', '[9007199254740992]'],
    ['17 digits', '[12345678901234567]'],
    ['1e400', '[1e400]'],
    ['1E2', '[1E2]'],
    ['1e2', '[1e2]'],
    ['1.5e-10', '[1.5e-10]'],
    ['-0', '[-0]'],
    ['1.0', '[1.0]'],
    ['1.2300', '[1.2300]'],
    ['0.1000000000000000055', '[0.1000000000000000055]'],
    ['0.0000001 (prints as 1e-7)', '[0.0000001]'],
    ['17 significant digits', '[0.12345678901234567]'],
    ['\\u escape', '["caf\\u00e9"]'],
    ['\\u escape in key', '{"\\u0061":1}'],
    ['\\/ escape', '["a\\/b"]'],
    ['lone surrogate', '["\ud800"]'],
    ['duplicate key', '{"a":1,"b":2,"a":3}'],
    ['duplicate key in nested object', '[{"x":{"k":1,"k":2}}]'],
    ['integer-like key', '{"b":1,"1":2}'],
  ];

  it.each(safe)('안전한 입력은 빠른 경로를 써야 함: %s', (input) => {
    expect(canUseNativeRoundTrip(input)).toBe(true);
  });

  it.each(unsafe)('%s 가 있으면 빠른 경로를 쓰지 않아야 함', (_, input) => {
    expect(canUseNativeRoundTrip(input)).toBe(false);
  });

  it('키가 많은 객체(Set 비교)에서도 중복 키를 찾아야 함', () => {
    const keys = Array.from({ length: 40 }, (_, i) => `"k${i}":${i}`);
    expect(canUseNativeRoundTrip(`{${keys.join(',')}}`)).toBe(true);
    expect(canUseNativeRoundTrip(`{${keys.join(',')},"k3":0}`)).toBe(false);
    expect(canUseNativeRoundTrip(`{${keys.join(',')},"k39":0}`)).toBe(false);
  });

  it('다른 객체에 같은 키가 있는 것은 중복이 아님', () => {
    expect(canUseNativeRoundTrip('[{"a":1},{"a":2},{"b":{"a":3}}]')).toBe(true);
    expect(canUseNativeRoundTrip('{"a":{"a":{"a":1}}}')).toBe(true);
  });

  it.each(safe)(
    '빠른 경로 결과는 JSON.stringify(JSON.parse()) 와 바이트 단위로 같아야 함: %s',
    (input) => {
      const value = JSON.parse(input);
      expect(minifyJson(input).result).toBe(JSON.stringify(value));
      for (const indent of [2, 4, 'tab'] as const) {
        expect(formatJson(input, indent).result).toBe(
          JSON.stringify(value, null, indent === 'tab' ? '\t' : indent)
        );
      }
    }
  );

  it('빠른 경로가 불가능한 입력도 원문을 유지해야 함', () => {
    for (const [, input] of unsafe) {
      const minified = minifyJson(input).result;
      expect(minified).toBe(input);
      expect(minifyJson(formatJson(input).result).result).toBe(input);
      expect(minifyJson(formatJson(input, 'tab').result).result).toBe(input);
    }
    expect(formatJson('{"a":1,"b":2,"a":3}').result).toBe('{\n  "a": 1,\n  "b": 2,\n  "a": 3\n}');
    expect(formatJson('{"b":1,"1":2}').result).toBe('{\n  "b": 1,\n  "1": 2\n}');
  });

  it('sortKeys 빠른 경로도 무손실 경로와 같은 순서여야 함 (__proto__ 포함)', () => {
    const input = '{"b":{"z":1,"__proto__":{"y":2,"x":3}},"a":[{"d":4,"c":5}],"B":6}';
    expect(canUseNativeRoundTrip(input)).toBe(true);
    // the same document with a -0 at the end goes through the lossless path
    const lossless = input.replace('"B":6', '"B":-0');
    expect(canUseNativeRoundTrip(lossless)).toBe(false);
    const fast = minifyJson(input, { sortKeys: true }).result;
    expect(fast).toBe('{"B":6,"a":[{"c":5,"d":4}],"b":{"__proto__":{"x":3,"y":2},"z":1}}');
    expect(minifyJson(lossless, { sortKeys: true }).result).toBe(fast.replace('"B":6', '"B":-0'));
    expect(formatJson(lossless, 2, { sortKeys: true }).result).toBe(
      formatJson(input, 2, { sortKeys: true }).result.replace('"B": 6', '"B": -0')
    );
  });
});

describe('무손실 경로 레이아웃', () => {
  // deterministic pseudo-random documents
  function makeRandom(seed: number) {
    let state = seed;
    const next = () => {
      state = (state * 1103515245 + 12345) & 0x7fffffff;
      return state / 0x7fffffff;
    };
    const build = (depth: number): unknown => {
      const r = next();
      if (depth > 3 || r < 0.3) {
        const pick = Math.floor(next() * 6);
        return [1, -2.5, 'str', true, null, '😀"\\'][pick];
      }
      if (r < 0.6) return Array.from({ length: Math.floor(next() * 4) }, () => build(depth + 1));
      const obj: Record<string, unknown> = {};
      for (let i = Math.floor(next() * 4); i > 0; i--)
        obj[`k${Math.floor(next() * 9)}`] = build(depth + 1);
      return obj;
    };
    // random whitespace between tokens of the compact text
    const spaced = (text: string) =>
      text.replace(/("(?:[^"\\]|\\.)*")|([{}[\],:])/g, (m) => (next() < 0.5 ? ` ${m}\n\t` : m));
    return { build, spaced };
  }

  it('JSON.stringify와 같은 레이아웃이어야 함 (무작위 문서, -0 으로 무손실 경로 강제)', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const { build, spaced } = makeRandom(seed);
      const value = build(0);
      const input = spaced(JSON.stringify([value, 0]).replace(/,0\]$/, ',-0]'));
      expect(canUseNativeRoundTrip(input)).toBe(false);
      for (const indent of [2, 4, 'tab'] as const) {
        const space = indent === 'tab' ? '\t' : indent;
        const expected = JSON.stringify([value, 0], null, space).replace(/0\n\]$/, '-0\n]');
        expect(formatJson(input, indent).result).toBe(expected);
      }
      expect(minifyJson(input).result).toBe(JSON.stringify([value, 0]).replace(/,0\]$/, ',-0]'));
    }
  });

  it('긴 문자열의 서로게이트 쌍, U+FEFF, 고립 서로게이트를 청크 경계에서도 유지해야 함', () => {
    // long enough to cross several 16K output chunks at odd offsets
    const emoji = 'a😀\ufeff'.repeat(20000);
    const input = `{"s":"${emoji}","n":1.0,"t":"\\u0041"}`;
    expect(formatJson(input).result).toBe(
      `{\n  "s": "${emoji}",\n  "n": 1.0,\n  "t": "\\u0041"\n}`
    );
    expect(minifyJson(` ${input} `).result).toBe(input);
    // a pair whose high half is exactly the last unit of the first 16K chunk
    const pretty = `[\n  "${'x'.repeat(16378)}😀",\n  1.0\n]`;
    expect(pretty.indexOf('😀')).toBe(16383);
    expect(formatJson(`["${'x'.repeat(16378)}😀",1.0]`).result).toBe(pretty);
    const compact = `["${'x'.repeat(16381)}😀",1.0]`;
    expect(compact.indexOf('😀')).toBe(16383);
    expect(minifyJson(`["${'x'.repeat(16381)}😀", 1.0]`).result).toBe(compact);
    // U+FEFF as the first unit of the second chunk must not be dropped as a BOM
    const bom = `["${'x'.repeat(16379)}\ufeff",1.0]`;
    expect(formatJson(bom).result.indexOf('\ufeff')).toBe(16384);
    expect(minifyJson(formatJson(bom).result).result).toBe(bom);
    const lone = `["${'x'.repeat(16383)}\ud83d", "\udc00", 1.0]`;
    expect(formatJson(lone).result).toBe(
      `[\n  "${'x'.repeat(16383)}\ud83d",\n  "\udc00",\n  1.0\n]`
    );
    expect(minifyJson(lone, { sortKeys: true }).result).toBe(lone.replace(/, /g, ','));
  });
});
