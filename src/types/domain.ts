export type Platform =
  | 'Instagram'
  | 'TikTok'
  | 'YouTube'
  | 'Meta Ads'
  | 'Website'
  | 'Email';

export type ContentType = 'video' | 'image';

export type UsageType =
  | 'organic'
  | 'paid advertising'
  | 'website'
  | 'email'
  | 'other';

export type PermissionStatus =
  | 'Active'
  | 'Upcoming'
  | 'Expiring Soon'
  | 'Expired'
  | 'Pending Approval'
  | 'Restricted'
  | 'Incomplete';

export type NotificationCategory =
  | 'expired'
  | 'expiring_soon'
  | 'pending_approval';

export interface WorkspaceNotification {
  id: string;
  category: NotificationCategory;
  title: string;
  description: string;
  targetPage: 'expiring' | 'rights';
  isRead: boolean;
}

export type CampaignStatus =
  | 'Draft'
  | 'Planning'
  | 'Awaiting Approval'
  | 'Ready to Launch'
  | 'Scheduled'
  | 'Live'
  | 'Paused'
  | 'Completed'
  | 'Cancelled'
  | 'Archived';

export type Territory =
  | 'United States'
  | 'United Kingdom'
  | 'Australia'
  | 'US & UK'
  | 'US, UK & Australia'
  | 'Worldwide';

export type Country = 'United States' | 'United Kingdom' | 'Australia' | 'Canada' | 'New Zealand';

export interface Client {
  id: string;
  brandName: string;
  website: string;
  industry: string;
  primaryMarket: string;
  contactName: string;
  contactEmail: string;
  notes: string;
  createdAt: string;
}

export interface SocialHandles {
  instagram?: string;
  tiktok?: string;
  youtube?: string;
}

export interface Creator {
  id: string;
  fullName: string;
  email: string;
  socialHandles: SocialHandles;
  primaryPlatform: Platform;
  country: Country;
  associatedClientIds: string[];
  notes: string;
  createdAt: string;
}

export interface ContentAsset {
  id: string;
  title: string;
  creatorId: string; // Required: every content asset must belong to a creator
  clientId: string; // Brand client association
  platform: Platform;
  contentUrl: string;
  contentType: ContentType;
  thumbnailUrl?: string;
  dateAdded: string;
  durationOrFormat?: string;
}

export interface UsageRight {
  id: string;
  creatorId: string;
  contentAssetId: string;
  clientId: string;
  permissionType: string;
  allowedPlatforms: Platform[];
  usageTypes: UsageType[];
  territory: Territory | '';
  startDate: string;
  expirationDate: string;
  exclusivityTerms: string;
  usageRestrictions: string;
  documentId?: string;
  documentName: string;
  permissionEvidence: string;
  internalNotes: string;
  updatedAt: string;
}

export interface UsageRightVersion {
  id: string;
  usageRightId: string;
  snapshot: UsageRight;
  createdAt: string;
  createdBy: string;
}

export interface Campaign {
  id: string;
  name: string;
  clientId: string;
  startDate: string;
  endDate: string;
  intendedPlatforms: Platform[];
  intendedUsageTypes: UsageType[];
  targetTerritory: Territory;
  selectedAssetIds: string[];
  status: CampaignStatus;
  notes: string;
}

export interface DocumentRecord {
  id: string;
  title: string;
  documentType: 'Creator Agreement' | 'Usage Addendum' | 'Whitelisting Approval' | 'Email Confirmation' | 'Talent Release';
  clientId: string;
  creatorId: string;
  fileName: string;
  fileSizeLabel: string;
  uploadedAt: string;
  notes: string;
  storagePath?: string | null;
}

export interface DocumentAuditEntry {
  id: string;
  action: 'CREATE' | 'UPDATE' | 'DELETE';
  entityLabel: string;
  actorId: string | null;
  createdAt: string;
  details: Record<string, unknown>;
}

export interface ActivityLogItem {
  id: string;
  action: string;
  entityType: 'client' | 'creator' | 'content' | 'right' | 'campaign' | 'document';
  entityLabel: string;
  actor: string;
  timestamp: string;
}

export interface WorkspaceSettings {
  agencyName: string;
  workspaceRegion: 'United States' | 'United Kingdom' | 'Australia';
  expiringSoonWindowDays: number;
  defaultTerritory: Territory;
  clearanceStrictMode: boolean;
  emailRemindersEnabled: boolean;
  emailReminderRecipients: string[];
}

export interface AssetClearanceCheck {
  assetId: string;
  assetTitle: string;
  creatorName: string;
  isCleared: boolean;
  matchedRightId?: string;
  effectiveStatus: PermissionStatus | 'Missing';
  reasons: string[];
}

export interface CampaignClearanceReport {
  isCleared: boolean;
  clearedCount: number;
  totalAssets: number;
  summaryReason: string;
  assetChecks: AssetClearanceCheck[];
}

export type DashboardPage =
  | 'overview'
  | 'clients'
  | 'creators'
  | 'content'
  | 'rights'
  | 'spark-codes'
  | 'campaigns'
  | 'expiring'
  | 'documents'
  | 'settings';


export type SparkCodeStatus = 'Upcoming' | 'Active' | 'Expired' | 'Revoked';

export interface SparkCode {
  id: string;
  contentAssetId: string;
  usageRightId: string;
  code: string;
  startDate: string;
  expirationDate: string;
  durationDays: number;
  status: SparkCodeStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type WorkspaceRole = 'owner_admin' | 'account_manager' | 'media_buyer';

export interface WorkspaceMember {
  userId: string;
  email: string;
  fullName: string;
  role: WorkspaceRole;
  joinedAt: string;
  isCurrentUser: boolean;
}

export interface OrganizationInvite {
  id: string;
  email: string;
  role: WorkspaceRole;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  createdAt: string;
  expiresAt: string;
  acceptedAt?: string | null;
}

export interface WorkspaceSummary {
  organizationId: string;
  name: string;
  role: WorkspaceRole;
}

