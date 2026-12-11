import { afterEach, describe, expect, it } from 'vitest';
import {
  clearCustomerServiceHistory,
  portalLoginUrl,
} from './auth';

describe('customer service auth helpers', () => {
  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('登录回跳地址保留当前平台、查询串和锚点', () => {
    expect(
      portalLoginUrl(
        'http://localhost:5274/agent/knowledge/assistant?tab=sources#answer-3',
        '/',
      ),
    ).toBe(
      'http://localhost:5274/login?redirect=%2Fagent%2Fknowledge%2Fassistant%3Ftab%3Dsources%23answer-3',
    );
  });

  it('会话失效时只清理客服记录，不触碰业务页面数据', () => {
    sessionStorage.setItem('md.customer-service-widget:v1:alice', '{"messages":[]}');
    sessionStorage.setItem('md.customer-service-widget:v1:bob', '{"messages":[]}');
    sessionStorage.setItem('business:draft', 'keep-me');
    localStorage.setItem('md.customer-service-widget:v1:legacy', '{"messages":[]}');
    localStorage.setItem('business:snapshot', 'keep-me-too');

    clearCustomerServiceHistory();

    expect(sessionStorage.getItem('md.customer-service-widget:v1:alice')).toBeNull();
    expect(sessionStorage.getItem('md.customer-service-widget:v1:bob')).toBeNull();
    expect(sessionStorage.getItem('business:draft')).toBe('keep-me');
    expect(localStorage.getItem('md.customer-service-widget:v1:legacy')).toBeNull();
    expect(localStorage.getItem('business:snapshot')).toBe('keep-me-too');
  });
});
