import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Campaign, ContentAsset, Creator, CreatorDeliverable, Platform } from '../../../types/domain';
import {
  createCreatorAssignment,
  createCreatorTask,
  createCreatorContract,
  createCreatorDeliverable,
  loadCreatorWorkflow,
  recordAgencyDraftReview,
  sendClientDraftReviewRequest,
  submitCreatorDraft,
  startAgencyDraftReview,
  transitionCreatorTask,
  sendCreatorAssignmentInvitation,
  revokeCreatorAssignmentInvitation,
  sendCreatorContractForSignature,
  cancelCreatorContractRequest,
  acceptCreatorFinalSubmission,
  requestCreatorFinalCorrections,
  transitionCreatorDeliverable,
  type CreatorWorkflowBundle,
} from '../../../services/supabase/creatorWorkflowService';

interface Props {
  creator: Creator;
  campaigns: Campaign[];
  contentAssets: ContentAsset[];
  canWrite: boolean;
}

const fieldClass = 'w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-indigo-600 focus:outline-none';
const buttonClass = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50';

export const CreatorWorkflowPanel: React.FC<Props> = ({ creator, campaigns, contentAssets, canWrite }) => {
  const [workflow, setWorkflow] = useState<CreatorWorkflowBundle>({
    assignments: [], contracts: [], deliverables: [], drafts: [], reviews: [], clientReviewRequests: [], tasks: [], finalSubmissions: [],
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [campaignId, setCampaignId] = useState('');
  const [newDeliverableAssignment, setNewDeliverableAssignment] = useState('');
  const [deliverableTitle, setDeliverableTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [draftUrls, setDraftUrls] = useState<Record<string, string>>({});
  const [draftNotes, setDraftNotes] = useState<Record<string, string>>({});
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [finalReviewNotes, setFinalReviewNotes] = useState<Record<string, string>>({});
  const [finalContentTypes, setFinalContentTypes] = useState<Record<string, 'video' | 'image'>>({});
  const [finalPlatforms, setFinalPlatforms] = useState<Record<string, Platform>>({});
  const [newTaskAssignment, setNewTaskAssignment] = useState('');
  const [creatorTaskTitle, setCreatorTaskTitle] = useState('');
  const [creatorTaskDueDate, setCreatorTaskDueDate] = useState('');
  const [creatorTaskDescription, setCreatorTaskDescription] = useState('');
  const [contractTerms, setContractTerms] = useState<Record<string, string>>({});

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setWorkflow(await loadCreatorWorkflow(creator.id));
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load creator workflows.');
    } finally {
      setLoading(false);
    }
  }, [creator.id]);

  useEffect(() => { void refresh(); }, [refresh]);

  const campaignNames = useMemo(
    () => new Map(campaigns.map((campaign) => [campaign.id, campaign.name])),
    [campaigns],
  );

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await action();
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The workflow action failed.');
    } finally {
      setBusy(false);
    }
  };

  const addAssignment = () => {
    if (!campaignId) return;
    void run(async () => {
      await createCreatorAssignment(campaignId, creator.id);
      setCampaignId('');
    });
  };

  const addCreatorTask = () => {
    if (!newTaskAssignment || !creatorTaskTitle.trim()) return;
    void run(async () => {
      await createCreatorTask(newTaskAssignment, creatorTaskTitle, creatorTaskDueDate || null, creatorTaskDescription);
      setCreatorTaskTitle('');
      setCreatorTaskDueDate('');
      setCreatorTaskDescription('');
      setNewTaskAssignment('');
    });
  };

  const addDeliverable = () => {
    if (!newDeliverableAssignment || !deliverableTitle.trim()) return;
    void run(async () => {
      await createCreatorDeliverable(newDeliverableAssignment, deliverableTitle, dueDate || null);
      setDeliverableTitle('');
      setDueDate('');
    });
  };

  const submitDraft = (deliverable: CreatorDeliverable) => {
    void run(() => submitCreatorDraft(
      deliverable.id,
      draftUrls[deliverable.id] ?? '',
      draftNotes[deliverable.id] ?? '',
    ));
  };

  const latestDraftFor = (deliverableId: string) => workflow.drafts
    .filter((draft) => draft.deliverableId === deliverableId)
    .sort((a, b) => b.versionNumber - a.versionNumber)[0];

  const reviewFor = (draftId: string) => workflow.reviews.find(
    (review) => review.draftVersionId === draftId && review.reviewStage === 'Agency',
  );

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-900">Creator assignments &amp; deliverables</h2>
        <p className="mt-1 text-xs text-slate-500">Workflow states update from recorded actions. Draft approvals are attached to individual versions.</p>
      </div>
      <div className="space-y-4 p-5">
        {error && <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>}
        {loading ? <p className="text-xs text-slate-500">Loading creator workflow…</p> : (
          <>
            {canWrite && (
              <div className="flex flex-col gap-2 sm:flex-row">
                <select className={fieldClass} value={campaignId} onChange={(e) => setCampaignId(e.target.value)}>
                  <option value="">Assign to a campaign…</option>
                  {campaigns.map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}
                </select>
                <button type="button" className={buttonClass} disabled={busy || !campaignId} onClick={addAssignment}>Create assignment</button>
              </div>
            )}
            {workflow.assignments.length === 0 ? (
              <p className="rounded-md bg-slate-50 px-3 py-4 text-xs text-slate-500">This creator has no campaign assignments yet.</p>
            ) : workflow.assignments.map((assignment) => {
              const assignmentDeliverables = workflow.deliverables.filter((item) => item.assignmentId === assignment.id);
              const assignmentContracts = workflow.contracts.filter((item) => item.assignmentId === assignment.id);
              return (
                <div key={assignment.id} className="rounded-lg border border-slate-200">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
                    <div>
                      <p className="text-xs font-semibold text-slate-900">{campaignNames.get(assignment.campaignId) ?? 'Campaign'}</p>
                      <p className="mt-0.5 text-[11px] text-slate-500">Assignment · {assignment.status}</p>
                    </div>
                    {canWrite && ['Draft', 'Declined', 'Withdrawn'].includes(assignment.status) && (
                      <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => sendCreatorAssignmentInvitation(assignment.id))}>{assignment.status === 'Draft' ? 'Send invitation' : 'Send new invitation'}</button>
                    )}
                    {canWrite && assignment.status === 'Pending Response' && (
                      <button type="button" className={buttonClass} disabled={busy} onClick={() => {
                        if (window.confirm('Withdraw this invitation? The creator will no longer be able to respond using the current link.')) {
                          void run(() => revokeCreatorAssignmentInvitation(assignment.id));
                        }
                      }}>Withdraw invitation</button>
                    )}
                  </div>
                  <div className="space-y-3 p-4">
                    <div className="space-y-2 border-b border-slate-100 pb-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-semibold text-slate-800">Creator tasks ({workflow.tasks.filter((task) => task.assignmentId === assignment.id).length})</p>
                        {canWrite && <button type="button" className={buttonClass} onClick={() => setNewTaskAssignment(assignment.id)}>Add task</button>}
                      </div>
                      {newTaskAssignment === assignment.id && canWrite && (
                        <div className="grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-[1fr_140px_auto]">
                          <input className={fieldClass} value={creatorTaskTitle} onChange={(e) => setCreatorTaskTitle(e.target.value)} placeholder="Creator task" />
                          <input className={fieldClass} type="date" value={creatorTaskDueDate} onChange={(e) => setCreatorTaskDueDate(e.target.value)} />
                          <button type="button" className={buttonClass} disabled={busy || !creatorTaskTitle.trim()} onClick={addCreatorTask}>Save task</button>
                          <textarea className={fieldClass + ' sm:col-span-3'} rows={2} value={creatorTaskDescription} onChange={(e) => setCreatorTaskDescription(e.target.value)} placeholder="Task details (optional)" />
                        </div>
                      )}
                      {workflow.tasks.filter((task) => task.assignmentId === assignment.id).map((task) => (
                        <div key={task.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-100 p-2.5">
                          <div>
                            <p className="text-xs font-medium text-slate-800">{task.title}</p>
                            <p className="text-[11px] text-slate-500">{task.status}{task.dueAt ? ` · Due ${new Date(task.dueAt).toLocaleDateString()}` : ''}</p>
                            {task.status === 'Blocked' && task.blockedReason && <p className="text-[11px] text-amber-700">Blocked: {task.blockedReason}</p>}
                          </div>
                          {canWrite && <div className="flex flex-wrap gap-1">
                            {task.status === 'Pending' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCreatorTask(task.id, 'In Progress'))}>Start</button>}
                            {['Pending','In Progress'].includes(task.status) && <button type="button" className={buttonClass} disabled={busy} onClick={() => { const reason = window.prompt('Why is this creator task blocked?'); if (reason?.trim()) void run(() => transitionCreatorTask(task.id, 'Blocked', reason)); }}>Block</button>}
                            {task.status === 'Blocked' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCreatorTask(task.id, 'In Progress'))}>Resume</button>}
                            {task.status === 'In Progress' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCreatorTask(task.id, 'Completed'))}>Complete</button>}
                            {['Pending','In Progress','Blocked'].includes(task.status) && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCreatorTask(task.id, 'Cancelled'))}>Cancel</button>}
                          </div>}
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-slate-800">Deliverables ({assignmentDeliverables.length})</p>
                      {canWrite && <button type="button" className={buttonClass} onClick={() => setNewDeliverableAssignment(assignment.id)}>Add deliverable</button>}
                    </div>
                    {newDeliverableAssignment === assignment.id && canWrite && (
                      <div className="grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-[1fr_150px_auto]">
                        <input className={fieldClass} value={deliverableTitle} onChange={(e) => setDeliverableTitle(e.target.value)} placeholder="Deliverable name" />
                        <input className={fieldClass} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                        <div className="flex gap-2">
                          <button type="button" className={buttonClass} disabled={busy || !deliverableTitle.trim()} onClick={addDeliverable}>Save</button>
                          <button type="button" className={buttonClass} onClick={() => setNewDeliverableAssignment('')}>Cancel</button>
                        </div>
                      </div>
                    )}
                    {assignmentDeliverables.length === 0 ? <p className="text-[11px] text-slate-500">No deliverables have been added.</p> : assignmentDeliverables.map((deliverable) => {
                      const latestDraft = latestDraftFor(deliverable.id);
                      const agencyReview = latestDraft ? reviewFor(latestDraft.id) : undefined;
                      const clientReviewRequest = latestDraft ? workflow.clientReviewRequests.find((request) => request.draftVersionId === latestDraft.id && request.status === 'pending') : undefined;
                      return (
                        <div key={deliverable.id} className="rounded-md border border-slate-100 p-3">
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div>
                              <p className="text-xs font-medium text-slate-900">{deliverable.title}</p>
                              <p className="mt-0.5 text-[11px] text-slate-500">
                                {deliverable.status}{deliverable.dueAt ? ` · Due ${new Date(deliverable.dueAt).toLocaleDateString()}` : ''}
                              </p>
                            </div>
                            {canWrite && deliverable.status === 'Not Started' && (
                              <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCreatorDeliverable(deliverable.id, 'In Progress'))}>Start work</button>
                            )}
                          </div>
                          {latestDraft && (
                            <div className="mt-3 rounded-md bg-slate-50 p-3 text-[11px]">
                              <div className="flex flex-wrap justify-between gap-2">
                                <span className="font-semibold text-slate-800">Draft v{latestDraft.versionNumber}</span>
                                <a className="text-indigo-700 underline" href={latestDraft.draftUrl} target="_blank" rel="noreferrer">Open draft link</a>
                              </div>
                              {latestDraft.creatorNote && <p className="mt-1 text-slate-600">{latestDraft.creatorNote}</p>}
                              {agencyReview && <p className="mt-2 text-slate-600">Agency decision: {agencyReview.decision}{agencyReview.note ? ` · ${agencyReview.note}` : ''}</p>}
                            </div>
                          )}
                          {canWrite && ['In Progress', 'Changes Requested', 'Rejected'].includes(deliverable.status) && (
                            <div className="mt-3 space-y-2">
                              <input className={fieldClass} value={draftUrls[deliverable.id] ?? ''} onChange={(e) => setDraftUrls((current) => ({ ...current, [deliverable.id]: e.target.value }))} placeholder="Draft URL (Google Drive, Frame.io, review link…)" />
                              <input className={fieldClass} value={draftNotes[deliverable.id] ?? ''} onChange={(e) => setDraftNotes((current) => ({ ...current, [deliverable.id]: e.target.value }))} placeholder="Creator note (optional)" />
                              <button type="button" className={buttonClass} disabled={busy || !(draftUrls[deliverable.id] ?? '').trim()} onClick={() => submitDraft(deliverable)}>Record draft submission</button>
                            </div>
                          )}
                          {canWrite && latestDraft && deliverable.status === 'Draft Submitted' && !agencyReview && (
                            <button type="button" className={buttonClass + ' mt-3'} disabled={busy} onClick={() => void run(() => startAgencyDraftReview(deliverable.id))}>Start agency review</button>
                          )}
                          {canWrite && latestDraft && deliverable.status === 'Under Review' && !agencyReview && (
                            <div className="mt-3 space-y-2">
                              <textarea className={fieldClass} rows={2} value={reviewNotes[latestDraft.id] ?? ''} onChange={(e) => setReviewNotes((current) => ({ ...current, [latestDraft.id]: e.target.value }))} placeholder="Agency review notes" />
                              <div className="flex flex-wrap gap-2">
                                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => recordAgencyDraftReview(latestDraft.id, 'Approved for Client Review', reviewNotes[latestDraft.id] ?? ''))}>Approve for client review</button>
                                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => recordAgencyDraftReview(latestDraft.id, 'Changes Requested', reviewNotes[latestDraft.id] ?? ''))}>Request changes</button>
                                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => recordAgencyDraftReview(latestDraft.id, 'Rejected', reviewNotes[latestDraft.id] ?? ''))}>Reject draft</button>
                              </div>
                            </div>
                          )}
                          {(() => {
                            const latestFinal = workflow.finalSubmissions
                              .filter((submission) => submission.deliverableId === deliverable.id)
                              .sort((a, b) => b.submissionNumber - a.submissionNumber)[0];
                            if (!latestFinal) return null;
                            return (
                              <div className="mt-3 rounded-md bg-slate-50 p-3 text-[11px] text-slate-700">
                                <p className="font-semibold">Final submission v{latestFinal.submissionNumber} · {latestFinal.status.replace('_', ' ')}</p>
                                <a className="mt-1 inline-block text-indigo-700 underline" href={latestFinal.finalUrl} target="_blank" rel="noreferrer">Open final content</a>
                                {latestFinal.creatorNote && <p className="mt-1">{latestFinal.creatorNote}</p>}
                                {latestFinal.reviewNote && <p className="mt-2 text-amber-800">Correction note: {latestFinal.reviewNote}</p>}
                              </div>
                            );
                          })()}
                          {canWrite && deliverable.status === 'Approved' && (() => {
                            const latestFinal = workflow.finalSubmissions
                              .filter((submission) => submission.deliverableId === deliverable.id)
                              .sort((a, b) => b.submissionNumber - a.submissionNumber)[0];
                            if (!latestFinal || latestFinal.status !== 'pending_review') return null;
                            return (
                              <div className="mt-3 space-y-2 rounded-md border border-slate-200 p-3">
                                <p className="text-xs font-semibold text-slate-800">Review creator's final content</p>
                                <select className={fieldClass} value={finalPlatforms[deliverable.id] ?? creator.primaryPlatform} onChange={(e) => setFinalPlatforms((current) => ({ ...current, [deliverable.id]: e.target.value as Platform }))}>\n                                  {(['Instagram','TikTok','YouTube','Meta Ads','Website','Email'] as Platform[]).map((platform) => <option key={platform} value={platform}>{platform}</option>)}\n                                </select>\n                                <select className={fieldClass} value={finalContentTypes[deliverable.id] ?? 'video'} onChange={(e) => setFinalContentTypes((current) => ({ ...current, [deliverable.id]: e.target.value as 'video' | 'image' }))}>
                                  <option value="video">Video</option>
                                  <option value="image">Image</option>
                                </select>
                                <textarea className={fieldClass} rows={2} maxLength={2000} value={finalReviewNotes[deliverable.id] ?? ''} onChange={(e) => setFinalReviewNotes((current) => ({ ...current, [deliverable.id]: e.target.value }))} placeholder="Feedback for the creator (required when requesting corrections)" />
                                <div className="flex flex-wrap gap-2">
                                  <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => acceptCreatorFinalSubmission(latestFinal.id, finalPlatforms[deliverable.id] ?? creator.primaryPlatform, finalContentTypes[deliverable.id] ?? 'video'))}>Accept and add to Content Library</button>
                                  <button type="button" className={buttonClass} disabled={busy || !(finalReviewNotes[deliverable.id] ?? '').trim()} onClick={() => void run(() => requestCreatorFinalCorrections(latestFinal.id, finalReviewNotes[deliverable.id] ?? ''))}>Request corrections</button>
                                </div>
                              </div>
                            );
                          })()}
                          {deliverable.status === 'Final Submitted' && <p className="mt-2 text-[11px] text-emerald-700">Accepted into Content Library: {contentAssets.find((asset) => asset.id === deliverable.finalContentAssetId)?.title ?? 'Final content asset'}</p>}\n                          {canWrite && deliverable.status === 'Final Submitted' && (
                            <button type="button" className={buttonClass + ' mt-3'} disabled={busy} onClick={() => void run(() => transitionCreatorDeliverable(deliverable.id, 'Completed'))}>Complete deliverable</button>
                          )}
                          {canWrite && deliverable.status === 'Awaiting Client Review' && latestDraft && (
                            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-indigo-50 px-3 py-2">
                              <p className="text-[11px] text-indigo-800">Agency approved this exact draft version. It is waiting for client review.</p>
                              {clientReviewRequest ? (
                                <span className="text-[11px] font-medium text-indigo-700">Review email sent · expires {new Date(clientReviewRequest.expiresAt).toLocaleDateString()}</span>
                              ) : (
                                <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => sendClientDraftReviewRequest(deliverable.id, latestDraft.id))}>Send to client for review</button>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                    {canWrite && assignmentContracts.length === 0 && (
                      <div className="space-y-2 border-t border-slate-100 pt-3">
                        <p className="text-[11px] text-slate-500">Create a contract record with the terms the creator will review.</p>
                        <textarea className={fieldClass} rows={3} value={contractTerms[assignment.id] ?? ''} onChange={(e) => setContractTerms((current) => ({ ...current, [assignment.id]: e.target.value }))} placeholder="Enter the agreed contract terms or summary…" />
                        <button type="button" className={buttonClass} disabled={busy || !(contractTerms[assignment.id] ?? '').trim()} onClick={() => void run(() => createCreatorContract(assignment.id, { campaignName: campaignNames.get(assignment.campaignId) ?? '', creatorName: creator.fullName, contractTerms: contractTerms[assignment.id].trim() }))}>Create contract record</button>
                      </div>
                    )}
                    {assignmentContracts.map((contract) => (
                      <div key={contract.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                        <p className="text-[11px] text-slate-600">Contract · {contract.status}</p>
                        {canWrite && contract.status === 'Draft' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => sendCreatorContractForSignature(contract.id))}>Send for creator acknowledgement</button>}
                        {['Sent', 'Viewed', 'Pending Signature'].includes(contract.status) && canWrite && (
                          <button type="button" className={buttonClass} disabled={busy} onClick={() => {
                            if (window.confirm('Cancel this contract request? The creator will no longer be able to use the current signing link.')) {
                              void run(() => cancelCreatorContractRequest(contract.id));
                            }
                          }}>Cancel request</button>
                        )}
                        {contract.status === 'Signed' && <span className="text-[11px] text-emerald-700">Creator acknowledgement recorded{contract.signedByName ? ` by ${contract.signedByName}` : ''}</span>}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
    </section>
  );
};
