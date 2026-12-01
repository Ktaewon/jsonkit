import { describe, it, expect } from 'vitest';
import { formatValue, processJsonToGraph } from '../graph-layout';
import { LosslessNumber, parseLossless } from '../lossless-json';

describe('processJsonToGraph', () => {
  it('작은 JSON은 모든 노드와 간선을 만들어야 함', () => {
    const { nodes, edges, truncated } = processJsonToGraph({ a: 1, b: [true, null] });
    // root, a, b, b[0], b[1]
    expect(nodes).toHaveLength(5);
    expect(edges).toHaveLength(4);
    expect(truncated).toBe(false);
  });

  it('노드 수 상한을 넘으면 잘라내고 표시해야 함', () => {
    const data = Array.from({ length: 50 }, (_, i) => ({ id: i, tags: ['x', 'y'] }));
    const { nodes, edges, truncated } = processJsonToGraph(data, 20);
    expect(nodes).toHaveLength(20);
    expect(truncated).toBe(true);
    // Every edge points at a node that exists
    const ids = new Set(nodes.map((n) => n.id));
    expect(edges.every((e) => ids.has(e.source) && ids.has(e.target))).toBe(true);
  });

  it('상한과 정확히 같으면 잘렸다고 표시하지 않아야 함', () => {
    const { nodes, truncated } = processJsonToGraph([1, 2], 3);
    expect(nodes).toHaveLength(3);
    expect(truncated).toBe(false);
  });
});

describe('processJsonToGraph: 숫자 원문 라벨', () => {
  it('parseLossless 값의 숫자 리프는 원문으로 표시해야 함', () => {
    const data = parseLossless('{"id":9223372036854775807,"n":[-0,1.0,1e400],"s":"x","o":{}}');
    const { nodes } = processJsonToGraph(data);
    const labels = nodes.map((n) => n.data.label);
    expect(labels).toEqual([
      'root (Object)',
      'id: 9223372036854775807',
      'n (Array [3])',
      '[0]: -0',
      '[1]: 1.0',
      '[2]: 1e400',
      's: x',
      'o (Object)',
    ]);
    expect(nodes[1].data).toMatchObject({ type: 'number', isPrimitive: true });
    expect(nodes[1].data.value).toBe('9223372036854775807');
  });

  it('formatValue', () => {
    expect(formatValue(new LosslessNumber('1E2'))).toBe('1E2');
    expect(formatValue(1.5)).toBe('1.5');
    expect(formatValue(null)).toBe('null');
  });
});
