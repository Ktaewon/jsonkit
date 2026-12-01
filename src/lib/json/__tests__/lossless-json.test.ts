import { describe, it, expect } from 'vitest';
import {
  LosslessNumber,
  getAtPointer,
  isUnsafeInteger,
  parseLossless,
  stringifyLossless,
  toPlainValue,
} from '../lossless-json';

describe('parseLossless / stringifyLossless', () => {
  const numbers = [
    '9223372036854775807',
    '1e400',
    '0.1000000000000000055',
    '-0',
    '1.0',
    '1E2',
    '1.2300',
  ];

  it.each(numbers)('%s 원문을 유지해야 함', (num) => {
    const value = parseLossless(`{"x":[${num}]}`) as { x: LosslessNumber[] };
    expect(value.x[0]).toBeInstanceOf(LosslessNumber);
    expect(value.x[0].raw).toBe(num);
    expect(stringifyLossless(value)).toBe(`{"x":[${num}]}`);
  });

  it('JSON.parse와 같은 구조 (중복 키는 마지막 값, __proto__ 는 일반 키, 문자열 디코딩)', () => {
    const text =
      '{"a":1,"__proto__":{"p":true},"s":"caf\\u00e9 \\"q\\"","a":2,"n":null,"e":[],"o":{}}';
    expect(toPlainValue(parseLossless(text))).toEqual(JSON.parse(text));
    expect(Object.keys(parseLossless(text) as object)).toEqual(Object.keys(JSON.parse(text)));
  });

  it('레이아웃은 JSON.stringify와 같아야 함', () => {
    const text = '{"a":[1,{"b":[]},{}],"c":"x","d":[true,false,null]}';
    for (const space of [undefined, 2, 4, '\t']) {
      expect(stringifyLossless(parseLossless(text), space)).toBe(
        JSON.stringify(JSON.parse(text), null, space)
      );
    }
    const odd = { u: undefined, f: () => 1, d: new Date(0), arr: [undefined, NaN, Infinity] };
    expect(stringifyLossless(odd, 2)).toBe(JSON.stringify(odd, null, 2));
  });

  it('잘못된 JSON은 JSON.parse 오류를 던져야 함', () => {
    expect(() => parseLossless('[1,]')).toThrow(SyntaxError);
  });

  it('isUnsafeInteger', () => {
    expect(isUnsafeInteger('9007199254740991')).toBe(false);
    expect(isUnsafeInteger('9007199254740992')).toBe(true);
    expect(isUnsafeInteger('-9223372036854775808')).toBe(true);
    expect(isUnsafeInteger('1e400')).toBe(false);
  });

  it('getAtPointer', () => {
    const value = parseLossless('{"a/b":[0,{"~x":5}]}');
    expect((getAtPointer(value, '/a~1b/1/~0x').value as LosslessNumber).raw).toBe('5');
    expect(getAtPointer(value, '/a~1b/2').found).toBe(false);
    expect(getAtPointer(value, '').value).toBe(value);
  });
});
