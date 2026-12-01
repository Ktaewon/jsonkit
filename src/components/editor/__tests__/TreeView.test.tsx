import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { JsonTreeView, getType } from '../TreeView';
import { LosslessNumber, parseJsonForView } from '@/lib/json/lossless-json';

function render(data: unknown) {
  return renderToStaticMarkup(
    <NextIntlClientProvider
      timeZone="UTC"
      locale="en"
      messages={{ Common: { copied: 'Copied', copyFailed: 'Failed' } }}
    >
      <JsonTreeView data={data} />
    </NextIntlClientProvider>
  );
}

describe('JsonTreeView (lossless numbers)', () => {
  const input =
    '{"id":9223372036854775807,"n":[-0,1.0,1e400,1E2,0.1000000000000000055],"s":"x","b":true,"z":null}';

  it('숫자를 원문 그대로 보여줘야 함', () => {
    const { data } = parseJsonForView(input);
    const html = render(data);
    for (const text of [
      '9223372036854775807',
      '-0',
      '1.0',
      '1e400',
      '1E2',
      '0.1000000000000000055',
    ]) {
      expect(html).toContain(`>${text}</span>`);
    }
    expect(html).not.toContain('9223372036854776000');
    expect(html).toContain('&quot;x&quot;');
    expect(html).toContain('>true</span>');
    expect(html).toContain('>null</span>');
    // a number is a leaf, not an object with a "raw" member
    expect(html).not.toContain('raw');
  });

  it('getType 은 LosslessNumber 를 number 로 봐야 함', () => {
    expect(getType(new LosslessNumber('1.0'))).toBe('number');
    expect(getType(1)).toBe('number');
    expect(getType([])).toBe('array');
    expect(getType({})).toBe('object');
  });

  it('최상위 숫자도 원문으로', () => {
    const { data } = parseJsonForView(' 9007199254740993 ');
    expect(render(data)).toContain('>9007199254740993</span>');
  });
});

describe('parseJsonForView', () => {
  it('빈 입력, 잘못된 입력, 정상 입력', () => {
    expect(parseJsonForView('  ')).toEqual({ data: null, error: null });
    expect(parseJsonForView('{bad')).toEqual({ data: null, error: 'Invalid JSON' });
    const { data, error } = parseJsonForView('{"id":9223372036854775807}');
    expect(error).toBeNull();
    expect(((data as Record<string, unknown>).id as LosslessNumber).raw).toBe(
      '9223372036854775807'
    );
  });
});
