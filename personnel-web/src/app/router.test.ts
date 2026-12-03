import { describe, expect, it } from 'vitest';
import { router } from './router';

describe('personnel routes', () => {
  it('keeps RBAC sections deep-linkable under /personnel', () => {
    expect(router.resolve('/users').name).toBe('personnel');
    expect(router.resolve('/roles').params.section).toBe('roles');
    expect(router.resolve('/permissions').params.section).toBe('permissions');
  });
});
