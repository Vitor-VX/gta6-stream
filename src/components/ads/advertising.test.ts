import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adsConfig, hasAdConsent, httpsUrl, type ConsentData } from './advertising';

const granted: ConsentData = { cmpStatus: 'loaded', eventStatus: 'useractioncomplete', gdprApplies: true,
  tcString: 'test-consent', vendor: { consents: { 755: true } }, purpose: { consents: { 1: true, 3: true, 4: true } } };
test('ads remain off without publisher configuration', () => assert.equal(adsConfig.approved, false));
test('missing, pending, failed or revoked consent never enables ads', () => {
  for (const data of [{}, { ...granted, eventStatus: 'cmpuishown' }, { ...granted, tcString: '' },
    { ...granted, gdprApplies: undefined }, { ...granted, vendor: { consents: { 755: false } } },
    { ...granted, purpose: { consents: { 1: true, 3: false, 4: true } } }]) {
    assert.equal(hasAdConsent(data, true), false);
  }
  assert.equal(hasAdConsent(granted, false), false);
});
test('completed CMP decisions permit requests only on the supported paths', () => {
  assert.equal(hasAdConsent(granted, true), true);
  assert.equal(hasAdConsent({ cmpStatus: 'loaded', eventStatus: 'tcloaded', gdprApplies: false }, true), true);
});
test('only HTTPS tags and SDKs are accepted', () => {
  for (const url of ['', 'javascript:alert(1)', '//example.com', 'http://example.com']) assert.equal(httpsUrl(url), false);
  assert.equal(httpsUrl('https://example.com/vast'), true);
});
