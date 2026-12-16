import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import UsageTrendChart from './UsageTrendChart.vue';

const rows = [
  { bucketStartMs: 1_700_000_000_000, requests: 8, inputTokens: 0, outputTokens: 0, totalTokens: 600, errors: 1 },
  { bucketStartMs: 1_700_000_300_000, requests: 13, inputTokens: 0, outputTokens: 0, totalTokens: 1_000, errors: 2 },
];

describe('UsageTrendChart', () => {
  it('请求趋势的 Y 轴标出具体整数刻度', () => {
    const wrapper = mount(UsageTrendChart, {
      props: {
        title: '请求趋势',
        rows,
        series: [
          { key: 'requests', label: '请求数', color: '#4f7cff' },
          { key: 'errors', label: '失败数', color: '#df5c5c' },
        ],
      },
    });

    const labels = wrapper.findAll('svg text.axis').map((node) => node.text()).slice(0, 5);
    expect(labels).toEqual(['16', '12', '8', '4', '0']);
  });

  it('Token 趋势的 Y 轴使用 k 收敛且不出现重复刻度', () => {
    const wrapper = mount(UsageTrendChart, {
      props: {
        title: 'Token 趋势',
        rows,
        series: [{ key: 'totalTokens', label: '总 Token', color: '#36a269' }],
      },
    });

    const labels = wrapper.findAll('svg text.axis').map((node) => node.text()).slice(0, 5);
    expect(labels).toEqual(['1k', '750', '500', '250', '0']);
  });
});