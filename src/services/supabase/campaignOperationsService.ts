import { supabase } from '../../lib/supabaseClient';
import { getCurrentOrganization } from './workspaceService';
import {
  CampaignIssue,
  CampaignImpressionTarget,
  CampaignIssueSeverity,
  CampaignIssueStatus,
  CampaignTask,
  CampaignTaskStatus,
} from '../../types/domain';

async function requireWriteWorkspace() {
  const workspace = await getCurrentOrganization();
  if (workspace.role === 'media_buyer') throw new Error('Read-only Media Buyer accounts cannot change campaign workflows.');
  return workspace;
}

const mapTask = (row: any): CampaignTask => ({
  id: row.id,
  campaignId: row.campaign_id,
  title: row.title,
  description: row.description ?? '',
  dueAt: row.due_at,
  assigneeUserId: row.assignee_user_id,
  status: row.status,
  blockedReason: row.blocked_reason ?? '',
  completedAt: row.completed_at,
  createdAt: row.created_at,
});

const mapIssue = (row: any): CampaignIssue => ({
  id: row.id,
  campaignId: row.campaign_id,
  title: row.title,
  description: row.description ?? '',
  severity: row.severity,
  status: row.status,
  resolvedAt: row.resolved_at,
  closedAt: row.closed_at,
  createdAt: row.created_at,
});

export async function loadCampaignOperations(campaignId: string): Promise<{ tasks: CampaignTask[]; issues: CampaignIssue[]; impressionTarget: CampaignImpressionTarget | null }> {
  const { organizationId } = await getCurrentOrganization();
  const [tasksResult, issuesResult, impressionResult] = await Promise.all([
    supabase.from('campaign_tasks').select('*').eq('organization_id', organizationId)
      .eq('campaign_id', campaignId).order('created_at', { ascending: false }),
    supabase.from('campaign_issues').select('*').eq('organization_id', organizationId)
      .eq('campaign_id', campaignId).order('created_at', { ascending: false }),
    supabase.from('campaign_impression_targets').select('*').eq('organization_id', organizationId)
      .eq('campaign_id', campaignId).maybeSingle(),
  ]);
  if (tasksResult.error) throw tasksResult.error;
  if (issuesResult.error) throw issuesResult.error;
  if (impressionResult.error) throw impressionResult.error;
  const impressionTarget = impressionResult.data ? {
    id: impressionResult.data.id,
    campaignId: impressionResult.data.campaign_id,
    targetImpressions: Number(impressionResult.data.target_impressions),
    actualImpressions: Number(impressionResult.data.actual_impressions),
    lastReportedAt: impressionResult.data.last_reported_at,
  } : null;
  return {
    tasks: (tasksResult.data ?? []).map(mapTask),
    issues: (issuesResult.data ?? []).map(mapIssue),
    impressionTarget,
  };
}



export async function sendCampaignApprovalRequest(campaignId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('client-draft-review', {
    body: { action: 'send_campaign_approval', campaignId },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Could not send the campaign approval request.');
}

export async function saveCampaignImpressionTarget(
  campaignId: string,
  targetImpressions: number,
  actualImpressions: number,
): Promise<void> {
  const { organizationId, userId } = await requireWriteWorkspace();
  if (!Number.isSafeInteger(targetImpressions) || targetImpressions <= 0) throw new Error('Target impressions must be a positive whole number.');
  if (!Number.isSafeInteger(actualImpressions) || actualImpressions < 0) throw new Error('Actual impressions must be zero or a positive whole number.');
  const { error } = await supabase.from('campaign_impression_targets').upsert({
    organization_id: organizationId,
    campaign_id: campaignId,
    target_impressions: targetImpressions,
    actual_impressions: actualImpressions,
    last_reported_at: new Date().toISOString(),
    updated_by: userId,
  }, { onConflict: 'organization_id,campaign_id' });
  if (error) throw error;
}

export async function createCampaignTask(
  campaignId: string,
  title: string,
  dueAt: string | null,
  description: string,
): Promise<CampaignTask> {
  const { organizationId, userId } = await requireWriteWorkspace();
  const { data, error } = await supabase.from('campaign_tasks').insert({
    organization_id: organizationId,
    campaign_id: campaignId,
    title: title.trim(),
    due_at: dueAt,
    description: description.trim() || null,
    created_by: userId,
  }).select('*').single();
  if (error) throw error;
  return mapTask(data);
}

export async function transitionCampaignTask(
  taskId: string,
  status: CampaignTaskStatus,
  blockedReason?: string,
): Promise<void> {
  const { organizationId } = await requireWriteWorkspace();
  const patch: Record<string, unknown> = { status };
  if (status === 'Blocked') patch.blocked_reason = blockedReason?.trim() || '';
  if (status === 'In Progress') patch.blocked_reason = null;
  const { error } = await supabase.from('campaign_tasks').update(patch)
    .eq('organization_id', organizationId).eq('id', taskId);
  if (error) throw error;
}

export async function createCampaignIssue(
  campaignId: string,
  title: string,
  description: string,
  severity: CampaignIssueSeverity,
): Promise<CampaignIssue> {
  const { organizationId, userId } = await requireWriteWorkspace();
  const { data, error } = await supabase.from('campaign_issues').insert({
    organization_id: organizationId,
    campaign_id: campaignId,
    title: title.trim(),
    description: description.trim() || null,
    severity,
    opened_by: userId,
  }).select('*').single();
  if (error) throw error;
  return mapIssue(data);
}

export async function transitionCampaignIssue(issueId: string, status: CampaignIssueStatus): Promise<void> {
  const { organizationId } = await requireWriteWorkspace();
  const { error } = await supabase.from('campaign_issues').update({ status })
    .eq('organization_id', organizationId).eq('id', issueId);
  if (error) throw error;
}
