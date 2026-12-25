import { describe, expect, it } from 'vitest';
import { buildUrl, createPath } from './url';

describe('url helpers', () => {
  it('joins the deployment base exactly once', () => {
    expect(createPath('/agent-platform', '/api/agents')).toBe('/agent-platform/api/agents');
    expect(createPath('/agent-platform', '/agent-platform/api/agents'))
      .toBe('/agent-platform/api/agents');
    expect(createPath('', '/api/agents')).toBe('/api/agents');
  });

  it('omits empty query values while preserving false and zero', () => {
    expect(buildUrl('/api/runs', {
      page: 0,
      active: false,
      keyword: '',
      missing: undefined,
      nullish: null,
    })).toBe('/api/runs?page=0&active=false');
  });
});
