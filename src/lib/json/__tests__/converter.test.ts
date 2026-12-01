import { describe, it, expect } from 'vitest';
import { EOL } from 'node:os';
import {
  jsonToYaml,
  yamlToJson,
  jsonToXml,
  xmlToJson,
  jsonToCsv,
  csvToJson,
  convert,
  CONVERSION_PAIRS,
  CONVERSION_EXAMPLES,
  getConversionPair,
  parseConversionPair,
  isConversionPair,
  yamlFloatToJson,
  yamlIntToJson,
} from '../converter';

describe('JSON to YAML', () => {
  it('간단한 객체를 YAML로 변환해야 함', () => {
    const result = jsonToYaml('{"name": "test", "value": 123}');
    expect(result.success).toBe(true);
    expect(result.result).toContain('name: test');
    expect(result.result).toContain('value: 123');
  });

  it('배열을 YAML로 변환해야 함', () => {
    const result = jsonToYaml('[1, 2, 3]');
    expect(result.success).toBe(true);
    expect(result.result).toContain('- 1');
  });

  it('유효하지 않은 JSON에 대해 에러를 반환해야 함', () => {
    const result = jsonToYaml('{invalid}');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});

describe('YAML to JSON', () => {
  it('간단한 YAML을 JSON으로 변환해야 함', () => {
    const yaml = `name: test
value: 123`;
    const result = yamlToJson(yaml);
    expect(result.success).toBe(true);
    const parsed = JSON.parse(result.result);
    expect(parsed.name).toBe('test');
    expect(parsed.value).toBe(123);
  });

  it('YAML 배열을 JSON으로 변환해야 함', () => {
    const yaml = `- 1
- 2
- 3`;
    const result = yamlToJson(yaml);
    expect(result.success).toBe(true);
    const parsed = JSON.parse(result.result);
    expect(parsed).toEqual([1, 2, 3]);
  });
});

describe('JSON to XML', () => {
  it('간단한 객체를 XML로 변환해야 함', () => {
    const result = jsonToXml('{"root": {"name": "test"}}');
    expect(result.success).toBe(true);
    expect(result.result).toContain('<name>');
    expect(result.result).toContain('test');
  });

  it('유효하지 않은 JSON에 대해 에러를 반환해야 함', () => {
    const result = jsonToXml('{invalid}');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});

describe('XML to JSON', () => {
  it('간단한 XML을 JSON으로 변환해야 함', () => {
    const xml = '<root><name>test</name></root>';
    const result = xmlToJson(xml);
    expect(result.success).toBe(true);
    expect(result.result).toContain('root');
    expect(result.result).toContain('name');
  });
});

describe('JSON to CSV', () => {
  it('객체 배열을 CSV로 변환해야 함', () => {
    const result = jsonToCsv('[{"name": "a", "value": 1}, {"name": "b", "value": 2}]');
    expect(result.success).toBe(true);
    expect(result.result).toContain('name');
    expect(result.result).toContain('value');
  });

  it('단일 객체를 CSV로 변환해야 함', () => {
    const result = jsonToCsv('{"name": "test", "value": 123}');
    expect(result.success).toBe(true);
    expect(result.result).toContain('name');
  });

  it('유효하지 않은 JSON에 대해 에러를 반환해야 함', () => {
    const result = jsonToCsv('{invalid}');
    expect(result.success).toBe(false);
    expect(result.error).toBeDefined();
  });
});

describe('CSV to JSON', () => {
  it('CSV를 JSON 배열로 변환해야 함', () => {
    const csv = `name,value
a,1
b,2`;
    const result = csvToJson(csv);
    expect(result.success).toBe(true);
    const parsed = JSON.parse(result.result);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].name).toBe('a');
  });
});

describe('convert 함수', () => {
  it('빈 문자열을 처리해야 함', () => {
    const result = convert('', 'yaml', 'json-to-format');
    expect(result.success).toBe(true);
    expect(result.result).toBe('');
  });

  it('JSON을 YAML로 변환해야 함', () => {
    const result = convert('{"a": 1}', 'yaml', 'json-to-format');
    expect(result.success).toBe(true);
    expect(result.result).toContain('a: 1');
  });

  it('YAML을 JSON으로 변환해야 함', () => {
    const result = convert('a: 1', 'yaml', 'format-to-json');
    expect(result.success).toBe(true);
    expect(result.result).toContain('"a"');
  });

  it('JSON을 XML로 변환해야 함', () => {
    const result = convert('{"root": "value"}', 'xml', 'json-to-format');
    expect(result.success).toBe(true);
  });

  it('XML을 JSON으로 변환해야 함', () => {
    const result = convert('<root>value</root>', 'xml', 'format-to-json');
    expect(result.success).toBe(true);
  });

  it('JSON을 CSV로 변환해야 함', () => {
    const result = convert('[{"a": 1}]', 'csv', 'json-to-format');
    expect(result.success).toBe(true);
  });

  it('CSV를 JSON으로 변환해야 함', () => {
    const result = convert('name,value\na,1', 'csv', 'format-to-json');
    expect(result.success).toBe(true);
  });
});

describe('Conversion pairs', () => {
  it('format과 direction으로 pair slug를 만들고 다시 파싱해야 함', () => {
    for (const { value, format, direction } of CONVERSION_PAIRS) {
      expect(getConversionPair(format, direction)).toBe(value);
      expect(parseConversionPair(value)).toEqual({ format, direction });
    }
  });

  it('지원하지 않는 pair를 거부해야 함', () => {
    expect(isConversionPair('json-to-yaml')).toBe(true);
    expect(isConversionPair('foo')).toBe(false);
    expect(isConversionPair('yaml-to-xml')).toBe(false);
  });

  it('모든 예제 입력이 변환에 성공해야 함', () => {
    for (const { value, format, direction } of CONVERSION_PAIRS) {
      const result = convert(CONVERSION_EXAMPLES[value], format, direction);
      expect(result.success, value).toBe(true);
      expect(result.result.length, value).toBeGreaterThan(0);
    }
  });
});

describe('숫자 원문 보존', () => {
  const big = '9223372036854775807';

  it('JSON -> YAML 은 숫자를 원문 그대로 plain scalar 로 써야 함', () => {
    const result = jsonToYaml(
      `{"id":${big},"nums":[1e400,-0,1.0,1E2,1.2300,0.1000000000000000055,9007199254740993]}`
    );
    expect(result.result).toBe(
      [
        `id: ${big}`,
        'nums:',
        '  - 1e400',
        '  - -0',
        '  - 1.0',
        '  - 1E2',
        '  - 1.2300',
        '  - 0.1000000000000000055',
        '  - 9007199254740993',
        '',
      ].join('\n')
    );
    // still numbers (not quoted strings) for a YAML reader
    expect(yamlToJson(result.result).result).toContain(`"id": ${big}`);
  });

  it('JSON -> XML 은 텍스트/속성에 원문을 써야 함', () => {
    const result = jsonToXml(`{"r":{"_attributes":{"id":${big}},"v":1.0,"w":[1e400,-0]}}`);
    expect(result.result).toBe(`<r id="${big}">\n  <v>1.0</v>\n  <w>1e400</w>\n  <w>-0</w>\n</r>`);
  });

  it('JSON -> CSV 는 셀에 원문을 써야 함 (중첩 값 포함)', () => {
    const result = jsonToCsv(`[{"id":${big},"x":1.0,"o":{"n":1E2}},{"id":-0,"x":1e400}]`);
    expect(result.result).toBe(
      `"id","x","o"\n${big},1.0,"{""n"":1E2}"\n-0,1e400,`.replace(/\n/g, EOL)
    );
  });

  it('YAML -> JSON 은 JSON 으로 유효한 숫자 원문을 유지해야 함', () => {
    const result = yamlToJson(`id: ${big}\nn: [1.0, 1E2, -0, 1e400, 9007199254740993, 1.2300]\n`);
    expect(result.result).toBe(
      `{\n  "id": ${big},\n  "n": [\n    1.0,\n    1E2,\n    -0,\n    1e400,\n    9007199254740993,\n    1.2300\n  ]\n}`
    );
  });

  it('YAML 전용 숫자 표기는 double 을 거치지 않고 JSON 으로 바꿔야 함', () => {
    expect(yamlIntToJson('0x7FFFFFFFFFFFFFFF')).toBe(big);
    expect(yamlIntToJson('-0b11')).toBe('-3');
    expect(yamlIntToJson('0o17')).toBe('15');
    expect(yamlIntToJson('1_000')).toBe('1000');
    expect(yamlIntToJson('+5')).toBe('5');
    expect(yamlIntToJson('007')).toBe('7');
    expect(yamlFloatToJson('.5')).toBe('0.5');
    expect(yamlFloatToJson('+1.')).toBe('1.0');
    expect(yamlFloatToJson('1_000.000_1e3')).toBe('1000.0001e3');
    expect(yamlFloatToJson('.inf')).toBeNull();
    expect(yamlFloatToJson('.nan')).toBeNull();
    expect(yamlToJson('[0x7FFFFFFFFFFFFFFF, .inf, "12"]').result).toBe(
      `[\n  ${big},\n  null,\n  "12"\n]`
    );
  });

  it('XML -> JSON, CSV -> JSON 은 숫자를 문자열로 원문 그대로 둠', () => {
    expect(JSON.parse(xmlToJson(`<r><id>${big}</id><v>1.0</v></r>`).result)).toEqual({
      r: { id: { _text: big }, v: { _text: '1.0' } },
    });
    expect(JSON.parse(csvToJson(`id,v\n${big},1.0\n`).result)).toEqual([{ id: big, v: '1.0' }]);
  });
});
