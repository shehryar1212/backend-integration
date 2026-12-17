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


export type CampaignTaskStatus = 'Pending' | 'In Progress' | 'Blocked' | 'Completed' | 'Cancelled';
export type CampaignIssueStatus = 'Open' | 'Investigating' | 'Action Required' | 'Resolved' | 'Closed';
export type CampaignIssueSeverity = 'Low' | 'Medium' | 'High' | 'Critical';

export type CampaignImpressionStatus = 'Not Started' | 'On Track' | 'At Risk' | 'Behind' | 'Achieved' | 'Exceeded' | 'Missed' | 'Paused';

export interface CampaignImpressionTarget {
  id: string;
  campaignId: string;
  targetImpressions: number;
  actualImpressions: number;
  lastReportedAt: string;
}

export interface CampaignTask {
  id: string;
  campaignId: string;
  title: string;
  description: string;
  dueAt: string | null;
  assigneeUserId: string | null;
  status: CampaignTaskStatus;
  blockedReason: string;
  completedAt: string | null;
  createdAt: string;
}

export interface CampaignIssue {
  id: string;
  campaignId: string;
  title: string;
  description: string;
  severity: CampaignIssueSeverity;
  status: CampaignIssueStatus;
  resolvedAt: string | null;
  closedAt: string | null;
  createdAt: string;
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


export type CreatorAssignmentStatus =
  | 'Draft' | 'Invited' | 'Pending Response' | 'Accepted'
  | 'Declined' | 'Withdrawn' | 'Cancelled' | 'Completed';

export type CreatorContractStatus =
  | 'Draft' | 'Sent' | 'Viewed' | 'Pending Signature'
  | 'Signed' | 'Rejected' | 'Expired' | 'Superseded' | 'Cancelled';

export type CreatorDeliverableStatus =
  | 'Not Started' | 'In Progress' | 'Draft Submitted' | 'Under Review'
  | 'Changes Requested' | 'Awaiting Client Review' | 'Approved' | 'Rejected' | 'Final Submitted' | 'Completed';

export type DraftReviewStage = 'Agency' | 'Client';
export type DraftReviewDecision =
  | 'Approved for Client Review' | 'Changes Requested' | 'Rejected' | 'Approved';

export interface CreatorAssignment {
  id: string;
  campaignId: string;
  creatorId: string;
  status: CreatorAssignmentStatus;
  invitedAt: string | null;
  respondedAt: string | null;
  createdAt: string;
}

export interface CreatorContract {
  id: string;
  assignmentId: string;
  status: CreatorContractStatus;
  documentId: string | null;
  termsSnapshot: Record<string, unknown>;
  sentAt: string | null;
  viewedAt: string | null;
  signedAt: string | null;
  signedByName?: string | null;
  responseNote?: string | null;
  expiresAt: string | null;
  createdAt: string;
}

export interface CreatorTask {
  id: string;
  assignmentId: string;
  title: string;
  description: string;
  dueAt: string | null;
  status: CampaignTaskStatus;
  blockedReason: string;
  completedAt: string | null;
}

export interface CreatorDeliverable {
  id: string;
  assignmentId: string;
  title: string;
  dueAt: string | null;
  status: CreatorDeliverableStatus;
  finalContentAssetId: string | null;
  createdAt: string;
}

export interface CreatorDraftVersion {
  id: string;
  deliverableId: string;
  versionNumber: number;
  draftUrl: string;
  creatorNote: string;
  submittedAt: string;
}

export interface DraftReviewRecord {
  id: string;
  draftVersionId: string;
  reviewStage: DraftReviewStage;
  decision: DraftReviewDecision;
  reviewerLabel: string;
  note: string;
  decidedAt: string;
}

export interface ClientDraftReviewRequest {
  id: string;
  draftVersionId: string;
  status: 'pending' | 'approved' | 'changes_requested' | 'rejected' | 'expired' | 'revoked';
  expiresAt: string;
  createdAt: string;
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

export type ClientPortalRole = 'Reviewer' | 'Viewer';
export type ClientPortalInviteStatus = 'Invited' | 'Active' | 'Expired' | 'Revoked';

export interface ClientPortalInvite {
  id: string;
  clientId: string;
  email: string;
  role: ClientPortalRole;
  status: ClientPortalInviteStatus;
  createdAt: string;
  expiresAt: string;
  acceptedAt: string | null;
}

export interface WorkspaceSummary {
  organizationId: string;
  name: string;
  role: WorkspaceRole;
}

