import {
  AssetClearanceCheck,
  Campaign,
  CampaignClearanceReport,
  ContentAsset,
  Creator,
  PermissionStatus,
  Platform,
  Territory,
  UsageRight,
  UsageType,
} from '../types/domain';

export const RIGHTS_PLATFORMS: Platform[] = [
  'Instagram',
  'TikTok',
  'YouTube',
  'Meta Ads',
  'Website',
  'Email',
];

export const RIGHTS_USAGE_TYPES: UsageType[] = [
  'organic',
  'paid advertising',
  'website',
  'email',
  'other',
];

export const RIGHTS_TERRITORIES: Territory[] = [
  'United States',
  'United Kingdom',
  'Australia',
  'US & UK',
  'US, UK & Australia',
  'Worldwide',
];

export const MANUAL_PERMISSION_STATUSES: PermissionStatus[] = [
  'Active',
  'Expiring Soon',
  'Expired',
  'Pending Approval',
  'Restricted',
];

export function getCurrentISODate(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function getUTCISODate(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

export const REFERENCE_TODAY = getUTCISODate();

function resolveToday(today?: string): string {
  return today === undefined || today === REFERENCE_TODAY
    ? getUTCISODate()
    : today;
}

export function parseISODate(dateStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function isValidISODate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const date = parseISODate(dateStr);
  return date.toISOString().slice(0, 10) === dateStr;
}

export function addDaysToISODate(dateStr: string, days: number): string {
  if (!isValidISODate(dateStr)) return '';
  const date = parseISODate(dateStr);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function daysBetween(startDateStr: string, endDateStr: string): number {
  const start = parseISODate(startDateStr).getTime();
  const end = parseISODate(endDateStr).getTime();
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

export function daysUntil(dateStr: string, today?: string): number {
  return daysBetween(resolveToday(today), dateStr);
}

export function formatDisplayDate(dateStr: string): string {
  if (!isValidISODate(dateStr)) return '—';
  const date = parseISODate(dateStr);
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function validateUsageRight(right: Partial<UsageRight>): string[] {
  const errors: string[] = [];

  if (!right.creatorId) errors.push('Select a creator.');
  if (!right.contentAssetId) errors.push('Select a content asset.');
  if (!right.clientId) errors.push('Select a client.');
  if (!right.permissionType?.trim()) errors.push('Enter a permission type.');
  if (!right.allowedPlatforms?.length) errors.push('Select at least one allowed platform.');
  if (
    right.allowedPlatforms?.some((platform) => !RIGHTS_PLATFORMS.includes(platform))
  ) {
    errors.push('Choose valid allowed platforms.');
  }
  if (!right.usageTypes?.length) errors.push('Select at least one permitted usage type.');
  if (right.usageTypes?.some((usage) => !RIGHTS_USAGE_TYPES.includes(usage))) {
    errors.push('Choose valid permitted usage types.');
  }
  if (!right.territory || !RIGHTS_TERRITORIES.includes(right.territory)) {
    errors.push('Select a valid territory.');
  }
  if (!right.startDate || !isValidISODate(right.startDate)) {
    errors.push('Enter a valid permission start date.');
  }
  if (!right.expirationDate || !isValidISODate(right.expirationDate)) {
    errors.push('Enter a valid permission expiration date.');
  }
  if (
    right.startDate &&
    right.expirationDate &&
    isValidISODate(right.startDate) &&
    isValidISODate(right.expirationDate) &&
    right.expirationDate < right.startDate
  ) {
    errors.push('Expiration date must be on or after the start date.');
  }
  if (!right.documentId?.trim() && !right.permissionEvidence?.trim()) {
    errors.push('Add permission evidence or link a document reference.');
  }
  if (
    !right.manualStatus ||
    !MANUAL_PERMISSION_STATUSES.includes(right.manualStatus)
  ) {
    errors.push('Select a valid manual status.');
  }

  return errors;
}

export function computeEffectiveStatus(
  right: Partial<UsageRight>,
  expiringWindowDays: number = 30,
  today?: string
): PermissionStatus {
  if (validateUsageRight(right).length > 0) return 'Incomplete';

  const effectiveToday = resolveToday(today);
  const remaining = daysUntil(right.expirationDate!, effectiveToday);

  if (remaining < 0 || right.manualStatus === 'Expired') return 'Expired';
  if (right.manualStatus === 'Pending Approval') return 'Pending Approval';
  if (right.manualStatus === 'Restricted') return 'Restricted';
  if (right.startDate! > effectiveToday) return 'Upcoming';
  if (right.manualStatus === 'Expiring Soon' || remaining <= expiringWindowDays) {
    return 'Expiring Soon';
  }

  return 'Active';
}

/**
 * Checks whether a permission territory covers a campaign's target territory.
 */
export function territoryCovers(licensed: Territory | '', target: Territory): boolean {
  if (!licensed) return false;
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
  today?: string
): PermissionStatus | 'No Rights Recorded' {
  const assetRights = rights.filter((r) => r.contentAssetId === assetId);
  if (assetRights.length === 0) return 'No Rights Recorded';

  const effectiveToday = resolveToday(today);
  const statuses = assetRights.map((r) =>
    computeEffectiveStatus(r, expiringWindowDays, effectiveToday)
  );

  if (statuses.includes('Active')) return 'Active';
  if (statuses.includes('Expiring Soon')) return 'Expiring Soon';
  if (statuses.includes('Upcoming')) return 'Upcoming';
  if (statuses.includes('Restricted')) return 'Restricted';
  if (statuses.includes('Pending Approval')) return 'Pending Approval';
  if (statuses.includes('Incomplete')) return 'Incomplete';
  return 'Expired';
}

function validateCampaignRequest(campaign: Campaign): string[] {
  const errors: string[] = [];
  if (!campaign.clientId) errors.push('Select a campaign client.');
  if (!isValidISODate(campaign.startDate)) errors.push('Campaign start date is invalid.');
  if (!isValidISODate(campaign.endDate)) errors.push('Campaign end date is invalid.');
  if (
    isValidISODate(campaign.startDate) &&
    isValidISODate(campaign.endDate) &&
    campaign.endDate < campaign.startDate
  ) {
    errors.push('Campaign end date must be on or after its start date.');
  }
  if (campaign.intendedPlatforms.length === 0) {
    errors.push('Select at least one requested platform.');
  } else if (campaign.intendedPlatforms.some((platform) => !RIGHTS_PLATFORMS.includes(platform))) {
    errors.push('Campaign contains an unsupported requested platform.');
  }
  if (campaign.intendedUsageTypes.length === 0) {
    errors.push('Select at least one requested usage type.');
  } else if (campaign.intendedUsageTypes.some((usage) => !RIGHTS_USAGE_TYPES.includes(usage))) {
    errors.push('Campaign contains an unsupported requested usage type.');
  }
  if (!RIGHTS_TERRITORIES.includes(campaign.targetTerritory)) {
    errors.push('Select a valid campaign territory.');
  }
  return errors;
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
  today?: string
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

  const campaignValidationErrors = validateCampaignRequest(campaign);
  const effectiveToday = resolveToday(today);
  const assetChecks: AssetClearanceCheck[] = campaign.selectedAssetIds.map((assetId) => {
    const asset = assets.find((a) => a.id === assetId);
    const creator = creators.find((c) => c.id === asset?.creatorId);
    const assetTitle = asset?.title ?? 'Unknown Asset';
    const creatorName = creator?.fullName ?? 'Unknown Creator';

    if (!asset || !creator) {
      return {
        assetId,
        assetTitle,
        creatorName,
        isCleared: false,
        effectiveStatus: 'Incomplete',
        reasons: [!asset ? 'Selected content asset could not be found.' : 'Asset creator could not be found.'],
      };
    }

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
    let bestStatus: PermissionStatus = 'Incomplete';

    for (const right of linkedRights) {
      const effectiveStatus = computeEffectiveStatus(right, expiringWindowDays, effectiveToday);
      const reasons: string[] = [...campaignValidationErrors];
      let candidateStatus = effectiveStatus;
      if (
        campaignValidationErrors.length > 0 &&
        (candidateStatus === 'Active' ||
          candidateStatus === 'Expiring Soon' ||
          candidateStatus === 'Upcoming')
      ) {
        candidateStatus = 'Incomplete';
      }
      const markRestricted = () => {
        if (
          candidateStatus === 'Active' ||
          candidateStatus === 'Expiring Soon' ||
          candidateStatus === 'Upcoming'
        ) {
          candidateStatus = 'Restricted';
        }
      };
      const validationErrors = validateUsageRight(right);

      if (validationErrors.length > 0) {
        reasons.push(`Permission details are incomplete: ${validationErrors.join(' ')}`);
      }

      if (effectiveStatus === 'Expired') {
        reasons.push(`Permission expired on ${formatDisplayDate(right.expirationDate)}.`);
      } else if (effectiveStatus === 'Pending Approval') {
        reasons.push('Permission is still Pending Approval and not yet signed.');
      } else if (effectiveStatus === 'Restricted') {
        reasons.push(
          `Permission is marked Restricted${right.usageRestrictions ? `: ${right.usageRestrictions}` : '.'}`
        );
      }

      if (right.creatorId !== asset.creatorId) {
        reasons.push('Usage-rights record does not match the creator assigned to this asset.');
        markRestricted();
      }

      if (asset.clientId && right.clientId !== asset.clientId) {
        reasons.push('Usage-rights record does not match the client assigned to this asset.');
        markRestricted();
      }

      if (right.clientId !== campaign.clientId) {
        reasons.push('Usage-rights record is assigned to a different brand client.');
        markRestricted();
      }

      const missingPlatforms = campaign.intendedPlatforms.filter(
        (p) => !right.allowedPlatforms.includes(p)
      );
      if (missingPlatforms.length > 0) {
        reasons.push(
          `Allowed platforms exclude ${missingPlatforms.join(', ')}.`
        );
        markRestricted();
      }

      const missingUsageTypes = campaign.intendedUsageTypes.filter(
        (u) => !right.usageTypes.includes(u)
      );
      if (missingUsageTypes.length > 0) {
        reasons.push(
          `Usage type does not cover ${missingUsageTypes.join(', ')}.`
        );
        markRestricted();
      }

      if (!territoryCovers(right.territory, campaign.targetTerritory)) {
        reasons.push(
          `Licensed territory (${right.territory}) does not cover ${campaign.targetTerritory}.`
        );
        markRestricted();
      }

      if (
        isValidISODate(campaign.startDate) &&
        isValidISODate(right.startDate) &&
        right.startDate > campaign.startDate
      ) {
        reasons.push(
          `Permission starts ${formatDisplayDate(right.startDate)}, after campaign launch (${formatDisplayDate(campaign.startDate)}).`
        );
        markRestricted();
      }

      if (
        isValidISODate(campaign.endDate) &&
        isValidISODate(right.expirationDate) &&
        right.expirationDate < campaign.endDate
      ) {
        reasons.push(
          `Permission expires ${formatDisplayDate(right.expirationDate)}, before campaign ends (${formatDisplayDate(campaign.endDate)}).`
        );
        markRestricted();
      }

      const hasUnparsedRestrictions = [right.usageRestrictions, right.exclusivityTerms].some(
        (term) => term.trim() !== '' && !/^none\.?$/i.test(term.trim())
      );
      if (hasUnparsedRestrictions && effectiveStatus !== 'Restricted') {
        reasons.push(
          'Free-text restrictions or exclusivity terms require manual review before campaign clearance.'
        );
        markRestricted();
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
        bestStatus = candidateStatus;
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
