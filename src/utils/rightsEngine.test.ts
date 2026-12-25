import { strictEqual } from 'node:assert';
import { test } from 'node:test';
import {
  addDaysToISODate,
  computeEffectiveStatus,
  evaluateCampaignClearance,
  isValidISODate,
  territoryCovers,
} from './rightsEngine';
import type { Campaign, ContentAsset, Creator, UsageRight } from '../types/domain';

const creator: Creator = {
  id: 'creator-1',
  fullName: 'Test Creator',
  email: 'creator@example.test',
  socialHandles: { instagram: '@testcreator' },
  primaryPlatform: 'Instagram',
  country: 'United States',
  associatedClientIds: ['client-1'],
  notes: '',
  createdAt: '2026-01-01T00:00:00.000Z',
};

const asset: ContentAsset = {
  id: 'asset-1',
  title: 'Test Product Video',
  creatorId: creator.id,
  clientId: 'client-1',
  platform: 'Instagram',
  contentUrl: 'https://example.test/content/asset-1',
  contentType: 'video',
  dateAdded: '2026-01-01',
};

const right: UsageRight = {
  id: 'right-1',
  creatorId: creator.id,
  contentAssetId: asset.id,
  clientId: 'client-1',
  permissionType: 'Creator usage permission',
  allowedPlatforms: ['Instagram', 'Meta Ads'],
  usageTypes: ['organic', 'paid advertising'],
  territory: 'United States',
  startDate: '2026-01-01',
  expirationDate: '2027-02-15',
  exclusivityTerms: '',
  usageRestrictions: '',
  documentName: '',
  permissionEvidence: 'Email approval recorded by agency',
  internalNotes: '',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const campaign: Campaign = {
  id: 'campaign-1',
  name: 'Spring Launch',
  clientId: 'client-1',
  startDate: '2027-01-01',
  endDate: '2027-01-31',
  intendedPlatforms: ['Instagram', 'Meta Ads'],
  intendedUsageTypes: ['paid advertising'],
  targetTerritory: 'United States',
  selectedAssetIds: [asset.id],
  status: 'Draft',
  notes: '',
};

test('ISO date validation rejects impossible calendar dates', () => {
  strictEqual(isValidISODate('2024-02-29'), true);
  strictEqual(isValidISODate('2025-02-29'), false);
  strictEqual(isValidISODate('2026-13-01'), false);
  strictEqual(isValidISODate('2026-2-01'), false);
});

test('date arithmetic crosses month and year boundaries', () => {
  strictEqual(addDaysToISODate('2026-12-31', 1), '2027-01-01');
  strictEqual(addDaysToISODate('2027-01-01', -1), '2026-12-31');
  strictEqual(addDaysToISODate('invalid', 1), '');
});

test('permission status is derived from dates and evidence', () => {
  strictEqual(computeEffectiveStatus(right, 30, '2026-12-25'), 'Active');
  strictEqual(
    computeEffectiveStatus({ ...right, startDate: '2026-12-26' }, 30, '2026-12-25'),
    'Upcoming',
  );
  strictEqual(
    computeEffectiveStatus({ ...right, expirationDate: '2027-01-10' }, 30, '2026-12-25'),
    'Expiring Soon',
  );
  strictEqual(
    computeEffectiveStatus({ ...right, expirationDate: '2026-12-24' }, 30, '2026-12-25'),
    'Expired',
  );
  strictEqual(
    computeEffectiveStatus({ ...right, permissionEvidence: '' }, 30, '2026-12-25'),
    'Incomplete',
  );
});

test('territory matching requires the licensed territory to cover the campaign', () => {
  strictEqual(territoryCovers('Worldwide', 'Australia'), true);
  strictEqual(territoryCovers('US & UK', 'United Kingdom'), true);
  strictEqual(territoryCovers('United Kingdom', 'United States'), false);
  strictEqual(territoryCovers('', 'United States'), false);
});

test('campaign clearance passes only when the permission covers all requested conditions', () => {
  const report = evaluateCampaignClearance(
    campaign,
    [asset],
    [creator],
    [right],
    30,
    '2026-12-25',
  );

  strictEqual(report.isCleared, true);
  strictEqual(report.clearedCount, 1);
  strictEqual(report.totalAssets, 1);
  strictEqual(report.assetChecks[0].matchedRightId, right.id);
});

test('campaign clearance blocks missing rights and creator/client mismatches', () => {
  const missing = evaluateCampaignClearance(
    campaign,
    [asset],
    [creator],
    [],
    30,
    '2026-12-25',
  );
  strictEqual(missing.isCleared, false);
  strictEqual(missing.assetChecks[0].effectiveStatus, 'Missing');

  const mismatch = evaluateCampaignClearance(
    campaign,
    [asset],
    [creator],
    [{ ...right, creatorId: 'another-creator' }],
    30,
    '2026-12-25',
  );
  strictEqual(mismatch.isCleared, false);
  strictEqual(mismatch.assetChecks[0].effectiveStatus, 'Restricted');
  strictEqual(
    mismatch.assetChecks[0].reasons.some((reason) => reason.includes('does not match the creator')),
    true,
  );
});

test('campaign clearance requires permission dates to cover the full campaign', () => {
  const report = evaluateCampaignClearance(
    campaign,
    [asset],
    [creator],
    [{ ...right, expirationDate: '2027-01-15' }],
    30,
    '2026-12-25',
  );

  strictEqual(report.isCleared, false);
  strictEqual(
    report.assetChecks[0].reasons.some((reason) => reason.includes('before campaign ends')),
    true,
  );
});

test('free-text restrictions require manual clearance review', () => {
  const report = evaluateCampaignClearance(
    campaign,
    [asset],
    [creator],
    [{ ...right, usageRestrictions: 'No paid social advertising' }],
    30,
    '2026-12-25',
  );

  strictEqual(report.isCleared, false);
  strictEqual(report.assetChecks[0].effectiveStatus, 'Restricted');
  strictEqual(
    report.assetChecks[0].reasons.some((reason) => reason.includes('require manual review')),
    true,
  );
});
