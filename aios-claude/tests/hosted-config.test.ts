import { describe, expect, it } from 'vitest';
import { crmDestination } from '@/server/hosted-config';

describe('public CRM navigation', () => {
  it('never exposes private feed tokens or localhost from a hosted site', () => {
    expect(crmDestination({ AIOS_HOSTED: '1', AUTOINHERIT_SALES_FEED_URL: 'https://crm.example.com/api/feeds/secret/sales.json' })).toBe('https://crm.example.com/crm');
    expect(crmDestination({ AIOS_HOSTED: '1', AUTOINHERIT_SALES_FEED_URL: 'http://localhost:3000/api/feeds/secret/sales.json' })).toBeUndefined();
    expect(crmDestination({ AIOS_HOSTED: '1', AUTOINHERIT_CRM_URL: 'https://user:secret@crm.example.com/crm' })).toBeUndefined();
    expect(crmDestination({ AIOS_HOSTED: '1', AUTOINHERIT_CRM_URL: 'javascript:alert(1)' })).toBeUndefined();
  });
  it('preserves an explicit public CRM path without query credentials', () => {
    expect(crmDestination({ AIOS_HOSTED: '1', AUTOINHERIT_CRM_URL: 'https://crm.example.com/crm?token=secret#secret' })).toBe('https://crm.example.com/crm');
    expect(crmDestination({})).toBeUndefined();
  });
});
