import { describe, expect, it } from 'vitest';
import { router } from './router';

describe('portal routes', () => {
  it('keeps login and home in the portal application', () => {
    expect(router.resolve('/').name).toBe('home');
    expect(router.resolve('/login').name).toBe('login');
    expect(router.resolve('/study').name).toBe('study');
  });

  it('does not own platform workspaces', () => {
    expect(router.resolve('/personnel/').name).toBeUndefined();
    expect(router.resolve('/agent/').name).toBeUndefined();
    expect(router.resolve('/data/').name).toBeUndefined();
  });
});
