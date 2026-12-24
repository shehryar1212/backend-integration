import { supabase } from '../../lib/supabaseClient';
import { getCurrentOrganization } from './workspaceService';
import {
  CreatorAssignment,
  CreatorAssignmentStatus,
  CreatorContract,
  CreatorContractStatus,
  CreatorDeliverable,
  CreatorTask,
  CreatorDeliverableStatus,
  CreatorDraftVersion,
  ClientDraftReviewRequest,
  DraftReviewDecision,
  DraftReviewRecord,
} from '../../types/domain';

export interface CreatorWorkflowBundle {
  assignments: CreatorAssignment[];
  contracts: CreatorContract[];
  deliverables: CreatorDeliverable[];
  drafts: CreatorDraftVersion[];
  reviews: DraftReviewRecord[];
  clientReviewRequests: ClientDraftReviewRequest[];
  tasks: CreatorTask[];
  finalSubmissions: CreatorFinalSubmission[];
}

export interface CreatorFinalSubmission {
  id: string;
  deliverableId: string;
  submissionNumber: number;
  finalUrl: string;
  creatorNote: string;
  status: 'pending_review' | 'changes_requested' | 'accepted';
  reviewNote: string;
  submittedAt: string;
  reviewedAt: string | null;
  contentAssetId: string | null;
}

const mapAssignment = (row: any): CreatorAssignment => ({
  id: row.id,
  campaignId: row.campaign_id,
  creatorId: row.creator_id,
  status: row.status,
  invitedAt: row.invited_at,
  respondedAt: row.responded_at,
  createdAt: row.created_at,
});

const mapContract = (row: any): CreatorContract => ({
  id: row.id,
  assignmentId: row.assignment_id,
  status: row.status,
  documentId: row.document_id,
  termsSnapshot: row.terms_snapshot ?? {},
  sentAt: row.sent_at,
  viewedAt: row.viewed_at,
  signedAt: row.signed_at,
  signedByName: row.signed_by_name,
  responseNote: row.response_note,
  expiresAt: row.expires_at,
  createdAt: row.created_at,
});

const mapCreatorTask = (row: any): CreatorTask => ({
  id: row.id,
  assignmentId: row.assignment_id,
  title: row.title,
  description: row.description ?? '',
  dueAt: row.due_at,
  status: row.status,
  blockedReason: row.blocked_reason ?? '',
  completedAt: row.completed_at,
});

const mapDeliverable = (row: any): CreatorDeliverable => ({
  id: row.id,
  assignmentId: row.assignment_id,
  title: row.title,
  dueAt: row.due_at,
  status: row.status,
  finalContentAssetId: row.final_content_asset_id,
  createdAt: row.created_at,
});

const mapDraft = (row: any): CreatorDraftVersion => ({
  id: row.id,
  deliverableId: row.deliverable_id,
  versionNumber: row.version_number,
  draftUrl: row.draft_url,
  creatorNote: row.creator_note ?? '',
  submittedAt: row.submitted_at,
});

const mapReview = (row: any): DraftReviewRecord => ({
  id: row.id,
  draftVersionId: row.draft_version_id,
  reviewStage: row.review_stage,
  decision: row.decision,
  reviewerLabel: row.reviewer_label ?? '',
  note: row.note ?? '',
  decidedAt: row.decided_at,
});

async function requireWorkspaceWrite() {
  const workspace = await getCurrentOrganization();
  if (workspace.role === 'media_buyer') {
    throw new Error('Read-only Media Buyer accounts cannot change creator workflows.');
  }
  return workspace;
}

export async function loadCreatorWorkflow(creatorId: string): Promise<CreatorWorkflowBundle> {
  const { organizationId } = await getCurrentOrganization();
  const assignmentResult = await supabase
    .from('campaign_creator_assignments')
    .select('*')
    .eq('organization_id', organizationId)
    .eq('creator_id', creatorId)
    .order('created_at', { ascending: false });
  if (assignmentResult.error) throw assignmentResult.error;

  const assignmentRows = assignmentResult.data ?? [];
  const assignmentIds = assignmentRows.map((row: any) => row.id);
  if (!assignmentIds.length) {
    return { assignments: [], contracts: [], deliverables: [], drafts: [], reviews: [], clientReviewRequests: [], tasks: [], finalSubmissions: [] };
  }

  const [contractResult, deliverableResult, taskResult, inviteResult, finalSubmissionResult] = await Promise.all([
    supabase.from('creator_contracts').select('*')
      .eq('organization_id', organizationId).in('assignment_id', assignmentIds)
      .order('created_at', { ascending: false }),
    supabase.from('creator_deliverables').select('*')
      .eq('organization_id', organizationId).in('assignment_id', assignmentIds)
      .order('created_at', { ascending: false }),
    supabase.from('creator_tasks').select('*')
      .eq('organization_id', organizationId).in('assignment_id', assignmentIds)
      .order('created_at', { ascending: false }),
    supabase.from('creator_assignment_invites').select('assignment_id,status,expires_at')
      .eq('organization_id', organizationId).in('assignment_id', assignmentIds)
      .order('created_at', { ascending: false }),
    supabase.from('creator_final_submissions').select('*')
      .eq('organization_id', organizationId).order('submission_number', { ascending: false }),
  ]);
  if (contractResult.error) throw contractResult.error;
  if (deliverableResult.error) throw deliverableResult.error;
  if (taskResult.error) throw taskResult.error;
  if (inviteResult.error) throw inviteResult.error;
  if (finalSubmissionResult.error) throw finalSubmissionResult.error;

  const latestInviteByAssignment = new Map<string, { status: string; expiresAt: string }>();
  for (const invite of inviteResult.data ?? []) {
    if (!latestInviteByAssignment.has(invite.assignment_id)) {
      latestInviteByAssignment.set(invite.assignment_id, { status: invite.status, expiresAt: invite.expires_at });
    }
  }

  const deliverableRows = deliverableResult.data ?? [];
  const deliverableIds = deliverableRows.map((row: any) => row.id);
  let draftRows: any[] = [];
  let reviewRows: any[] = [];
  let clientRequestRows: any[] = [];

  if (deliverableIds.length) {
    const draftResult = await supabase.from('creator_draft_versions').select('*')
      .eq('organization_id', organizationId).in('deliverable_id', deliverableIds)
      .order('version_number', { ascending: false });
    if (draftResult.error) throw draftResult.error;
    draftRows = draftResult.data ?? [];
  }

  const draftIds = draftRows.map((row: any) => row.id);
  if (draftIds.length) {
    const [reviewResult, clientRequestResult] = await Promise.all([
      supabase.from('draft_review_decisions').select('*')
        .eq('organization_id', organizationId).in('draft_version_id', draftIds)
        .order('decided_at', { ascending: false }),
      supabase.from('client_draft_review_requests').select('*')
        .eq('organization_id', organizationId).in('draft_version_id', draftIds)
        .order('created_at', { ascending: false }),
    ]);
    if (reviewResult.error) throw reviewResult.error;
    if (clientRequestResult.error) throw clientRequestResult.error;
    reviewRows = reviewResult.data ?? [];
    clientRequestRows = clientRequestResult.data ?? [];
  }



  return {
    assignments: assignmentRows.map((row: any) => {
      const latestInvite = latestInviteByAssignment.get(row.id);
      const inviteExpired = latestInvite?.status === 'pending' && new Date(latestInvite.expiresAt).getTime() <= Date.now();
      return mapAssignment({ ...row, status: inviteExpired && row.status === 'Pending Response' ? 'Withdrawn' : row.status });
    }),
    contracts: (contractResult.data ?? []).map(mapContract),
    deliverables: deliverableRows.map(mapDeliverable),
    drafts: draftRows.map(mapDraft),
    reviews: reviewRows.map(mapReview),
    tasks: (taskResult.data ?? []).map(mapCreatorTask),
    finalSubmissions: (finalSubmissionResult.data ?? []).filter((row: any) => deliverableIds.includes(row.deliverable_id)).map((row: any): CreatorFinalSubmission => ({
      id: row.id, deliverableId: row.deliverable_id, submissionNumber: row.submission_number,
      finalUrl: row.final_url, creatorNote: row.creator_note ?? '', status: row.status,
      reviewNote: row.review_note ?? '', submittedAt: row.submitted_at, reviewedAt: row.reviewed_at,
      contentAssetId: row.content_asset_id,
    })),
    clientReviewRequests: clientRequestRows.map((row: any): ClientDraftReviewRequest => ({
      id: row.id,
      draftVersionId: row.draft_version_id,
      status: row.status === 'pending' && new Date(row.expires_at).getTime() <= Date.now() ? 'expired' : row.status,
      expiresAt: row.expires_at,
      createdAt: row.created_at,
    })),
  };
}

export async function createCreatorAssignment(campaignId: string, creatorId: string): Promise<CreatorAssignment> {
  const { organizationId, userId } = await requireWorkspaceWrite();
  const { data, error } = await supabase.from('campaign_creator_assignments')
    .insert({ organization_id: organizationId, campaign_id: campaignId, creator_id: creatorId, created_by: userId })
    .select('*').single();
  if (error) throw error;
  return mapAssignment(data);
}

export async function transitionCreatorAssignment(id: string, status: CreatorAssignmentStatus): Promise<void> {
  const { organizationId } = await requireWorkspaceWrite();
  const { error } = await supabase.from('campaign_creator_assignments')
    .update({ status }).eq('organization_id', organizationId).eq('id', id);
  if (error) throw error;
}


export async function revokeCreatorAssignmentInvitation(assignmentId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('creator-workflow-portal', {
    body: { action: 'revoke_invitation', assignmentId },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Could not withdraw the creator invitation.');
}

export async function sendCreatorAssignmentInvitation(assignmentId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('creator-workflow-portal', {
    body: { action: 'send_invitation', assignmentId },
  });
  if (error || data?.error) {
    throw new Error(data?.error || error?.message || 'Could not send the creator invitation.');
  }
}

export async function createCreatorContract(assignmentId: string, termsSnapshot: Record<string, unknown>): Promise<CreatorContract> {
  const { organizationId, userId } = await requireWorkspaceWrite();
  const { data, error } = await supabase.from('creator_contracts')
    .insert({ organization_id: organizationId, assignment_id: assignmentId, terms_snapshot: termsSnapshot, created_by: userId })
    .select('*').single();
  if (error) throw error;
  return mapContract(data);
}

export async function transitionCreatorContract(id: string, status: CreatorContractStatus): Promise<void> {
  const { organizationId } = await requireWorkspaceWrite();
  const { error } = await supabase.from('creator_contracts')
    .update({ status }).eq('organization_id', organizationId).eq('id', id);
  if (error) throw error;
}


export async function cancelCreatorContractRequest(contractId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('creator-workflow-portal', {
    body: { action: 'cancel_contract', contractId },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Could not cancel the creator contract request.');
}

export async function sendCreatorContractForSignature(contractId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('creator-workflow-portal', {
    body: { action: 'send_contract', contractId },
  });
  if (error || data?.error) {
    throw new Error(data?.error || error?.message || 'Could not send the creator contract.');
  }
}


export async function createCreatorTask(
  assignmentId: string,
  title: string,
  dueAt: string | null,
  description: string,
): Promise<CreatorTask> {
  const { organizationId, userId } = await requireWorkspaceWrite();
  const { data, error } = await supabase.from('creator_tasks').insert({
    organization_id: organizationId,
    assignment_id: assignmentId,
    title: title.trim(),
    due_at: dueAt,
    description: description.trim() || null,
    created_by: userId,
  }).select('*').single();
  if (error) throw error;
  return mapCreatorTask(data);
}

export async function transitionCreatorTask(id: string, status: CreatorTask['status'], blockedReason?: string): Promise<void> {
  const { organizationId } = await requireWorkspaceWrite();
  const patch: Record<string, unknown> = { status };
  if (status === 'Blocked') patch.blocked_reason = blockedReason?.trim() || '';
  if (status === 'In Progress') patch.blocked_reason = null;
  const { error } = await supabase.from('creator_tasks').update(patch)
    .eq('organization_id', organizationId).eq('id', id);
  if (error) throw error;
}

export async function createCreatorDeliverable(assignmentId: string, title: string, dueAt: string | null): Promise<CreatorDeliverable> {
  const { organizationId, userId } = await requireWorkspaceWrite();
  const { data, error } = await supabase.from('creator_deliverables')
    .insert({ organization_id: organizationId, assignment_id: assignmentId, title: title.trim(), due_at: dueAt, created_by: userId })
    .select('*').single();
  if (error) throw error;
  return mapDeliverable(data);
}

export async function transitionCreatorDeliverable(id: string, status: CreatorDeliverableStatus): Promise<void> {
  const { organizationId } = await requireWorkspaceWrite();
  const { error } = await supabase.from('creator_deliverables')
    .update({ status }).eq('organization_id', organizationId).eq('id', id);
  if (error) throw error;
}

export async function submitCreatorDraft(deliverableId: string, draftUrl: string, creatorNote: string): Promise<CreatorDraftVersion> {
  const { organizationId, userId } = await requireWorkspaceWrite();
  const normalizedUrl = draftUrl.trim();
  if (!/^https?:\/\//i.test(normalizedUrl)) throw new Error('Enter a valid draft URL beginning with https:// or http://.');

  const { data: deliverable, error: deliverableError } = await supabase
    .from('creator_deliverables').select('id,status').eq('organization_id', organizationId)
    .eq('id', deliverableId).single();
  if (deliverableError) throw deliverableError;
  if (!['In Progress', 'Changes Requested', 'Rejected'].includes(deliverable.status)) {
    throw new Error('Start the deliverable or address the requested changes before submitting a draft.');
  }

  const { data: previous, error: previousError } = await supabase
    .from('creator_draft_versions').select('version_number').eq('organization_id', organizationId)
    .eq('deliverable_id', deliverableId).order('version_number', { ascending: false }).limit(1);
  if (previousError) throw previousError;
  const versionNumber = (previous?.[0]?.version_number ?? 0) + 1;

  if (deliverable.status === 'Rejected') {
    const { error: restartError } = await supabase.from('creator_deliverables')
      .update({ status: 'In Progress' }).eq('organization_id', organizationId).eq('id', deliverableId);
    if (restartError) throw restartError;
  }

  const { data, error } = await supabase.from('creator_draft_versions')
    .insert({
      organization_id: organizationId,
      deliverable_id: deliverableId,
      version_number: versionNumber,
      draft_url: normalizedUrl,
      creator_note: creatorNote.trim() || null,
      submitted_by: userId,
    }).select('*').single();
  if (error) throw error;

  return mapDraft(data);
}

export async function startAgencyDraftReview(deliverableId: string): Promise<void> {
  await transitionCreatorDeliverable(deliverableId, 'Under Review');
}

export async function recordAgencyDraftReview(
  draftVersionId: string,
  decision: Extract<DraftReviewDecision, 'Approved for Client Review' | 'Changes Requested' | 'Rejected'>,
  note: string,
  reviewerLabel = 'Agency reviewer',
): Promise<void> {
  const { organizationId, userId } = await requireWorkspaceWrite();
  const { data: draft, error: draftError } = await supabase.from('creator_draft_versions')
    .select('id,deliverable_id').eq('organization_id', organizationId).eq('id', draftVersionId).single();
  if (draftError) throw draftError;

  const { data: deliverable, error: deliverableError } = await supabase.from('creator_deliverables')
    .select('id,status').eq('organization_id', organizationId).eq('id', draft.deliverable_id).single();
  if (deliverableError) throw deliverableError;
  if (deliverable.status !== 'Under Review') throw new Error('Start agency review before recording a decision.');

  const { error: decisionError } = await supabase.from('draft_review_decisions').insert({
    organization_id: organizationId,
    draft_version_id: draftVersionId,
    review_stage: 'Agency',
    decision,
    reviewer_id: userId,
    reviewer_label: reviewerLabel,
    note: note.trim() || null,
  });
  if (decisionError) throw decisionError;

}


export async function sendClientDraftReviewRequest(deliverableId: string, draftVersionId: string): Promise<void> {
  const { data, error } = await supabase.functions.invoke('client-draft-review', {
    body: { action: 'send', deliverableId, draftVersionId },
  });
  if (error || data?.error) {
    throw new Error(data?.error || error?.message || 'Could not send the client review request.');
  }
}

export async function requestCreatorFinalCorrections(submissionId: string, note: string): Promise<void> {
  await requireWorkspaceWrite();
  const { data, error } = await supabase.functions.invoke('creator-workflow-portal', {
    body: { action: 'review_final_submission', submissionId, decision: 'changes_requested', note },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Could not request final-content corrections.');
}

export async function acceptCreatorFinalSubmission(submissionId: string, platform: string, contentType: 'video' | 'image'): Promise<void> {
  await requireWorkspaceWrite();
  const { data, error } = await supabase.functions.invoke('creator-workflow-portal', {
    body: { action: 'review_final_submission', submissionId, decision: 'accepted', platform, contentType },
  });
  if (error || data?.error) throw new Error(data?.error || error?.message || 'Could not accept the final submission.');
}
