import React, { useCallback, useEffect, useState } from 'react';
import {
  Campaign,
  CampaignIssue,
  CampaignIssueSeverity,
  CampaignTask,
} from '../../../types/domain';
import {
  createCampaignIssue,
  createCampaignTask,
  loadCampaignOperations,
  transitionCampaignIssue,
  transitionCampaignTask,
  saveCampaignImpressionTarget,
} from '../../../services/supabase/campaignOperationsService';

interface Props { campaignId: string; campaignStatus: Campaign['status']; effectiveStatus: Campaign['status']; startDate: string; endDate: string; clearanceIsCleared: boolean; canWrite: boolean; onArchive: () => void; }

const fieldClass = 'w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-800 focus:border-indigo-600 focus:outline-none';
const buttonClass = 'rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50';

export const CampaignOperationsPanel: React.FC<Props> = ({ campaignId, campaignStatus, effectiveStatus, startDate, endDate, clearanceIsCleared, canWrite, onArchive }) => {
  const [tasks, setTasks] = useState<CampaignTask[]>([]);
  const [issues, setIssues] = useState<CampaignIssue[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskDueAt, setTaskDueAt] = useState('');
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDescription, setIssueDescription] = useState('');
  const [issueSeverity, setIssueSeverity] = useState<CampaignIssueSeverity>('Medium');
  const [targetImpressions, setTargetImpressions] = useState('');
  const [actualImpressions, setActualImpressions] = useState('');

  const canOperate = canWrite && campaignStatus !== 'Archived';
  const canAddItems = canWrite && !['Completed', 'Cancelled', 'Archived'].includes(campaignStatus);
  const unresolvedIssues = issues.some((issue) => !['Resolved','Closed'].includes(issue.status));
  const blockedTasks = tasks.some((task) => task.status === 'Blocked');
  const incompleteTasks = tasks.some((task) => !['Completed','Cancelled'].includes(task.status));
  const launchReadiness = ['Live', 'Paused', 'Completed', 'Archived'].includes(effectiveStatus)
    ? 'Launched'
    : campaignStatus === 'Draft'
      ? 'Not Started'
      : blockedTasks || unresolvedIssues || !clearanceIsCleared
        ? 'Blocked'
        : campaignStatus === 'Ready to Launch'
          ? 'Approved'
          : campaignStatus === 'Awaiting Approval' || !incompleteTasks
            ? 'Ready'
            : 'In Progress';
  const closeoutStatus = effectiveStatus === 'Archived'
    ? 'Closed'
    : !['Completed', 'Cancelled'].includes(effectiveStatus)
      ? 'Not Started'
      : blockedTasks || unresolvedIssues
        ? 'Blocked'
        : incompleteTasks
          ? 'In Progress'
          : 'Ready for Review';

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await loadCampaignOperations(campaignId);
      setTasks(result.tasks);
      setIssues(result.issues);
      setTargetImpressions(result.impressionTarget ? String(result.impressionTarget.targetImpressions) : '');
      setActualImpressions(result.impressionTarget ? String(result.impressionTarget.actualImpressions) : '0');
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load campaign operations.');
    } finally {
      setLoading(false);
    }
  }, [campaignId]);

  useEffect(() => { void refresh(); }, [refresh]);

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

  const addTask = () => {
    if (!taskTitle.trim()) return;
    void run(async () => {
      await createCampaignTask(campaignId, taskTitle, taskDueAt || null, taskDescription);
      setTaskTitle('');
      setTaskDescription('');
      setTaskDueAt('');
    });
  };

  const addIssue = () => {
    if (!issueTitle.trim()) return;
    void run(async () => {
      await createCampaignIssue(campaignId, issueTitle, issueDescription, issueSeverity);
      setIssueTitle('');
      setIssueDescription('');
      setIssueSeverity('Medium');
    });
  };


  const today = new Date().toISOString().slice(0, 10);
  const targetValue = Number(targetImpressions);
  const actualValue = Number(actualImpressions);
  const elapsedRatio = Math.max(0, Math.min(1,
    (new Date(`${today}T00:00:00`).getTime() - new Date(`${startDate}T00:00:00`).getTime()) /
    Math.max(1, new Date(`${endDate}T00:00:00`).getTime() - new Date(`${startDate}T00:00:00`).getTime())
  ));
  const impressionProgress = targetValue > 0 ? actualValue / targetValue : 0;
  const impressionStatus = !targetValue
    ? 'Not Started'
    : campaignStatus === 'Paused'
      ? 'Paused'
      : actualValue > targetValue
        ? 'Exceeded'
        : actualValue === targetValue
          ? 'Achieved'
          : campaignStatus === 'Completed' || campaignStatus === 'Cancelled' || today > endDate
            ? 'Missed'
            : today < startDate && actualValue === 0
              ? 'Not Started'
              : impressionProgress >= elapsedRatio
                ? 'On Track'
                : impressionProgress >= elapsedRatio * 0.75
                  ? 'At Risk'
                  : 'Behind';

  return (
    <section className="rounded-lg border border-slate-200 bg-white">
      <div className="border-b border-slate-200 px-5 py-4">
        <h3 className="text-sm font-semibold text-slate-900">Campaign operations</h3>
        <p className="mt-1 text-xs text-slate-500">Tasks and issues move through recorded actions. Statuses cannot be edited directly.</p>
      </div>
      <div className="space-y-6 p-5">
        {error && <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>}
        {loading ? <p className="text-xs text-slate-500">Loading campaign tasks and issues…</p> : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <div className="rounded-md border border-slate-200 p-3">
              <p className="text-[11px] text-slate-500">Launch readiness</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">{launchReadiness}</p>
              <p className="mt-1 text-[11px] text-slate-500">Calculated from clearance, tasks, issues and campaign approval state.</p>
            </div>
            <div className={`rounded-md border p-3 ${clearanceIsCleared ? 'border-emerald-200 bg-emerald-50/50' : 'border-amber-200 bg-amber-50/60'}`}>
              <p className="text-[11px] text-slate-500">Current clearance health</p>
              <p className={`mt-1 text-sm font-semibold ${clearanceIsCleared ? 'text-emerald-800' : 'text-amber-800'}`}>
                {clearanceIsCleared ? 'Clear' : ['Live', 'Paused'].includes(effectiveStatus) ? 'At Risk' : 'Blocked'}
              </p>
              <p className="mt-1 text-[11px] text-slate-600">
                {clearanceIsCleared
                  ? 'Current rights records cover the campaign requirements.'
                  : ['Live', 'Paused'].includes(effectiveStatus)
                    ? 'A live or paused campaign has a current rights issue. Review clearance and decide whether to pause or keep it paused.'
                    : 'Resolve rights issues before launch or resuming delivery.'}
              </p>
            </div>
            <div className="rounded-md border border-slate-200 p-3">
              <p className="text-[11px] text-slate-500">Campaign closeout</p>
              <p className="mt-1 text-sm font-semibold text-slate-900">{closeoutStatus}</p>
              <p className="mt-1 text-[11px] text-slate-500">Calculated from campaign completion, remaining tasks and unresolved issues.</p>
              {canWrite && closeoutStatus === 'Ready for Review' && (
                <button type="button" className={buttonClass + ' mt-3'} disabled={busy} onClick={onArchive}>
                  Archive campaign
                </button>
              )}
            </div>
          </div>
        )}
        {loading ? null : (
          <>
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-800">Tasks ({tasks.length})</h4>
              </div>
              {canAddItems && (
                <div className="grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-[1fr_150px_auto]">
                  <input className={fieldClass} value={taskTitle} onChange={(e) => setTaskTitle(e.target.value)} placeholder="New campaign task" />
                  <input className={fieldClass} type="date" value={taskDueAt} onChange={(e) => setTaskDueAt(e.target.value)} />
                  <button type="button" className={buttonClass} disabled={busy || !taskTitle.trim()} onClick={addTask}>Add task</button>
                  <textarea className={fieldClass + ' sm:col-span-3'} rows={2} value={taskDescription} onChange={(e) => setTaskDescription(e.target.value)} placeholder="Task details (optional)" />
                </div>
              )}
              {tasks.length === 0 ? <p className="text-[11px] text-slate-500">No tasks have been added to this campaign.</p> : (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {tasks.map((task) => (
                    <div key={task.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900">{task.title}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">{task.status}{task.dueAt ? ` · Due ${new Date(task.dueAt).toLocaleDateString()}` : ''}</p>
                        {task.description && <p className="mt-1 text-[11px] text-slate-600">{task.description}</p>}
                        {task.blockedReason && task.status === 'Blocked' && <p className="mt-1 text-[11px] text-amber-700">Blocked: {task.blockedReason}</p>}
                      </div>
                      {canOperate && <div className="flex flex-wrap gap-1.5">
                        {task.status === 'Pending' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignTask(task.id, 'In Progress'))}>Start</button>}
                        {['Pending','In Progress'].includes(task.status) && <button type="button" className={buttonClass} disabled={busy} onClick={() => { const reason = window.prompt('Why is this task blocked?'); if (reason?.trim()) void run(() => transitionCampaignTask(task.id, 'Blocked', reason)); }}>Block</button>}
                        {task.status === 'Blocked' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignTask(task.id, 'In Progress'))}>Resume</button>}
                        {task.status === 'In Progress' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignTask(task.id, 'Completed'))}>Complete</button>}
                        {['Pending','In Progress','Blocked'].includes(task.status) && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignTask(task.id, 'Cancelled'))}>Cancel</button>}
                      </div>}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 border-t border-slate-100 pt-5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-800">Impression target</h4>
                <span className="text-xs font-semibold text-slate-700">{impressionStatus}</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">Target impressions</label>
                  <input className={fieldClass} type="number" min="1" step="1" disabled={!canOperate} value={targetImpressions} onChange={(e) => setTargetImpressions(e.target.value)} placeholder="e.g. 100000" />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-500">Actual impressions</label>
                  <input className={fieldClass} type="number" min="0" step="1" disabled={!canOperate} value={actualImpressions} onChange={(e) => setActualImpressions(e.target.value)} placeholder="e.g. 42000" />
                </div>
                {canOperate && <button type="button" className={buttonClass + ' self-end'} disabled={busy || !(Number(targetImpressions) > 0) || !(Number(actualImpressions) >= 0)} onClick={() => void run(() => saveCampaignImpressionTarget(campaignId, Number(targetImpressions), Number(actualImpressions)))}>Save metrics</button>}
              </div>
              <p className="text-[11px] text-slate-500">Status is calculated from actual impressions, target and campaign dates. Behind means delivery is below 75% of the time-based pace; At Risk means below pace but at least 75% of it.</p>
            </div>
            <div className="space-y-3 border-t border-slate-100 pt-5">
              <h4 className="text-xs font-semibold text-slate-800">Issues ({issues.length})</h4>
              {canAddItems && (
                <div className="grid gap-2 rounded-md bg-slate-50 p-3 sm:grid-cols-[1fr_140px_auto]">
                  <input className={fieldClass} value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} placeholder="New campaign issue" />
                  <select className={fieldClass} value={issueSeverity} onChange={(e) => setIssueSeverity(e.target.value as CampaignIssueSeverity)}>
                    {(['Low','Medium','High','Critical'] as CampaignIssueSeverity[]).map((level) => <option key={level} value={level}>{level} severity</option>)}
                  </select>
                  <button type="button" className={buttonClass} disabled={busy || !issueTitle.trim()} onClick={addIssue}>Log issue</button>
                  <textarea className={fieldClass + ' sm:col-span-3'} rows={2} value={issueDescription} onChange={(e) => setIssueDescription(e.target.value)} placeholder="Describe the issue (optional)" />
                </div>
              )}
              {issues.length === 0 ? <p className="text-[11px] text-slate-500">No campaign issues have been logged.</p> : (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200">
                  {issues.map((issue) => (
                    <div key={issue.id} className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-slate-900">{issue.title}</p>
                        <p className="mt-0.5 text-[11px] text-slate-500">{issue.severity} · {issue.status}</p>
                        {issue.description && <p className="mt-1 text-[11px] text-slate-600">{issue.description}</p>}
                      </div>
                      {canOperate && <div className="flex flex-wrap gap-1.5">
                        {issue.status === 'Open' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignIssue(issue.id, 'Investigating'))}>Investigate</button>}
                        {['Open','Investigating'].includes(issue.status) && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignIssue(issue.id, 'Action Required'))}>Action required</button>}
                        {issue.status === 'Action Required' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignIssue(issue.id, 'Investigating'))}>Resume investigation</button>}
                        {['Investigating','Action Required'].includes(issue.status) && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignIssue(issue.id, 'Resolved'))}>Resolve</button>}
                        {issue.status === 'Resolved' && <button type="button" className={buttonClass} disabled={busy} onClick={() => void run(() => transitionCampaignIssue(issue.id, 'Closed'))}>Close</button>}
                      </div>}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
};
