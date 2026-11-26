import {
  AssetClearanceCheck,
  Campaign,
  CampaignClearanceReport,
  ContentAsset,
  Creator,
  PermissionStatus,
  Territory,
  UsageRight,
} from '../types/domain';

// Reference baseline date aligned with workspace calendar
export const REFERENCE_TODAY = '2026-11-25';

export function parseISODate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function daysBetween(startDateStr: string, endDateStr: string): number {
  const start = parseISODate(startDateStr).getTime();
  const end = parseISODate(endDateStr).getTime();
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

export function daysUntil(dateStr: string, today: string = REFERENCE_TODAY): number {
  return daysBetween(today, dateStr);
}

export function formatDisplayDate(dateStr: string): string {
  if (!dateStr) return '—';
  const date = parseISODate(dateStr);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/**
 * Computes the effective permission status.
 * Product Rule: Expired permissions must NEVER be displayed as active.
 */
export function computeEffectiveStatus(
  right: Pick<UsageRight, 'expirationDate' | 'manualStatus'>,
  expiringWindowDays: number = 30,
  today: string = REFERENCE_TODAY
): PermissionStatus {
  const remaining = daysUntil(right.expirationDate, today);

  if (remaining < 0) {
    return 'Expired';
  }

  if (right.manualStatus === 'Pending Approval') {
    return 'Pending Approval';
  }

  if (right.manualStatus === 'Restricted') {
    return 'Restricted';
  }

  if (remaining <= expiringWindowDays) {
    return 'Expiring Soon';
  }

  return 'Active';
}

/**
 * Checks whether a permission territory covers a campaign's target territory.
 */
export function territoryCovers(licensed: Territory, target: Territory): boolean {
  if (licensed === 'Worldwide') return true;
  if (licensed === target) return true;

  const expand = (t: Territory): Set<string> => {
    switch (t) {
      case 'United States':
        return new Set(['US']);
      case 'United Kingdom':
        return new Set(['UK']);
      case 'Australia':
        return new Set(['AU']);
      case 'US & UK':
        return new Set(['US', 'UK']);
      case 'US, UK & Australia':
        return new Set(['US', 'UK', 'AU']);
      case 'Worldwide':
        return new Set(['US', 'UK', 'AU', 'GLOBAL']);
    }
  };

  const licensedSet = expand(licensed);
  const targetSet = expand(target);
  for (const region of targetSet) {
    if (!licensedSet.has(region)) return false;
  }
  return true;
}

/**
 * Derives the aggregate rights status for a content asset from its usage rights.
 */
export function getAssetRightsStatus(
  assetId: string,
  rights: UsageRight[],
  expiringWindowDays: number = 30,
  today: string = REFERENCE_TODAY
): PermissionStatus | 'No Rights Recorded' {
  const assetRights = rights.filter((r) => r.contentAssetId === assetId);
  if (assetRights.length === 0) return 'No Rights Recorded';

  const statuses = assetRights.map((r) =>
    computeEffectiveStatus(r, expiringWindowDays, today)
  );

  if (statuses.includes('Active')) return 'Active';
  if (statuses.includes('Expiring Soon')) return 'Expiring Soon';
  if (statuses.includes('Restricted')) return 'Restricted';
  if (statuses.includes('Pending Approval')) return 'Pending Approval';
  return 'Expired';
}

/**
 * Evaluates full campaign clearance against actual usage conditions.
 * Product Rule:
 * - Campaign only shows "Cleared" when ALL selected content has valid permission
 *   for intended platform, usage type, territory, and campaign dates.
 * - Missing permission record is NEVER treated as approved.
 */
export function evaluateCampaignClearance(
  campaign: Campaign,
  assets: ContentAsset[],
  creators: Creator[],
  rights: UsageRight[],
  expiringWindowDays: number = 30,
  today: string = REFERENCE_TODAY
): CampaignClearanceReport {
  if (campaign.selectedAssetIds.length === 0) {
    return {
      isCleared: false,
      clearedCount: 0,
      totalAssets: 0,
      summaryReason: 'Select at least one content asset to run clearance verification.',
      assetChecks: [],
    };
  }

  const assetChecks: AssetClearanceCheck[] = campaign.selectedAssetIds.map((assetId) => {
    const asset = assets.find((a) => a.id === assetId);
    const creator = creators.find((c) => c.id === asset?.creatorId);
    const assetTitle = asset?.title ?? 'Unknown Asset';
    const creatorName = creator?.fullName ?? 'Unknown Creator';

    const linkedRights = rights.filter((r) => r.contentAssetId === assetId);

    if (linkedRights.length === 0) {
      return {
        assetId,
        assetTitle,
        creatorName,
        isCleared: false,
        effectiveStatus: 'Missing',
        reasons: ['No usage-rights record exists for this content asset.'],
      };
    }

    // Check each linked right to see if at least one fully clears the campaign conditions
    let bestFailureReasons: string[] = [];
    let bestStatus: PermissionStatus = 'Expired';

    for (const right of linkedRights) {
      const effectiveStatus = computeEffectiveStatus(right, expiringWindowDays, today);
      const reasons: string[] = [];

      if (effectiveStatus === 'Expired') {
        reasons.push(`Permission expired on ${formatDisplayDate(right.expirationDate)}.`);
      } else if (effectiveStatus === 'Pending Approval') {
        reasons.push('Permission is still Pending Approval and not yet signed.');
      } else if (effectiveStatus === 'Restricted') {
        reasons.push(
          `Permission is marked Restricted${right.usageRestrictions ? `: ${right.usageRestrictions}` : '.'}`
        );
      }

      if (right.clientId !== campaign.clientId) {
        reasons.push('Usage-rights record is assigned to a different brand client.');
      }

      const missingPlatforms = campaign.intendedPlatforms.filter(
        (p) => !right.allowedPlatforms.includes(p)
      );
      if (missingPlatforms.length > 0) {
        reasons.push(
          `Allowed platforms exclude ${missingPlatforms.join(', ')}.`
        );
      }

      const missingUsageTypes = campaign.intendedUsageTypes.filter(
        (u) => !right.usageTypes.includes(u)
      );
      if (missingUsageTypes.length > 0) {
        reasons.push(
          `Usage type does not cover ${missingUsageTypes.join(', ')}.`
        );
      }

      if (!territoryCovers(right.territory, campaign.targetTerritory)) {
        reasons.push(
          `Licensed territory (${right.territory}) does not cover ${campaign.targetTerritory}.`
        );
      }

      if (right.startDate > campaign.startDate) {
        reasons.push(
          `Permission starts ${formatDisplayDate(right.startDate)}, after campaign launch (${formatDisplayDate(campaign.startDate)}).`
        );
      }

      if (right.expirationDate < campaign.endDate) {
        reasons.push(
          `Permission expires ${formatDisplayDate(right.expirationDate)}, before campaign ends (${formatDisplayDate(campaign.endDate)}).`
        );
      }

      if (reasons.length === 0) {
        return {
          assetId,
          assetTitle,
          creatorName,
          isCleared: true,
          matchedRightId: right.id,
          effectiveStatus,
          reasons: [],
        };
      }

      if (bestFailureReasons.length === 0 || reasons.length < bestFailureReasons.length) {
        bestFailureReasons = reasons;
        bestStatus = effectiveStatus;
      }
    }

    return {
      assetId,
      assetTitle,
      creatorName,
      isCleared: false,
      effectiveStatus: bestStatus,
      reasons: bestFailureReasons,
    };
  });

  const clearedCount = assetChecks.filter((c) => c.isCleared).length;
  const isCleared = clearedCount === assetChecks.length && assetChecks.length > 0;

  return {
    isCleared,
    clearedCount,
    totalAssets: assetChecks.length,
    summaryReason: isCleared
      ? `All ${clearedCount} content assets are cleared for campaign platforms, usage, territory, and dates.`
      : `${assetChecks.length - clearedCount} of ${assetChecks.length} selected assets have missing, expired, or incompatible permissions.`,
    assetChecks,
  };
}
