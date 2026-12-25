import React, { useEffect, useMemo, useState } from 'react';
import { CampaignOperationsPanel } from './CampaignOperationsPanel';
import {
  CheckCircle2,
  Edit2,
  FileText,
  Layers,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import {
  Campaign,
  Platform,
  Territory,
  UsageType,
  SparkCode,
} from '../../../types/domain';
import {
  evaluateCampaignClearance,
  formatDisplayDate,
  isValidISODate,
  REFERENCE_TODAY,
  getUTCISODate,
} from '../../../utils/rightsEngine';
import { EmptyState } from '../../ui/EmptyState';
import { Modal } from '../../ui/Modal';
import { StatusTag } from '../../ui/StatusTag';
import { listSparkCodesRecord } from '../../../services/supabase/sparkCodeService';
import { sendCampaignApprovalRequest } from '../../../services/supabase/campaignOperationsService';

const PLATFORMS: Platform[] = ['Instagram', 'TikTok', 'YouTube', 'Meta Ads', 'Website', 'Email'];
const USAGE_TYPES: UsageType[] = ['organic', 'paid advertising', 'website', 'email', 'other'];
const TERRITORIES: Territory[] = [
  'United States',
  'United Kingdom',
  'Australia',
  'US & UK',
  'US, UK & Australia',
  'Worldwide',
];

interface CampaignFormState {
  name: string;
  clientId: string;
  startDate: string;
  endDate: string;
  intendedPlatforms: Platform[];
  intendedUsageTypes: UsageType[];
  targetTerritory: Territory;
  selectedAssetIds: string[];
  notes: string;
}

export const CampaignsPage: React.FC = () => {
  const { state, addCampaign, updateCampaign, deleteCampaign, canWrite } = useWorkspace();
  const [selectedCampaignId, setSelectedCampaignId] = useState<string>(
    state.campaigns[0]?.id ?? ''
  );
  const [modalOpen, setModalOpen] = useState(false);
  const [formStep, setFormStep] = useState(1);
  const [editingCampaign, setEditingCampaign] = useState<Campaign | null>(null);
  const [formError, setFormError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [campaignToDelete, setCampaignToDelete] = useState<Campaign | null>(null);
  const [deleteError, setDeleteError] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);
  const [sparkCodes, setSparkCodes] = useState<SparkCode[]>([]);
  const [sparkCodesLoading, setSparkCodesLoading] = useState(true);
  const [sparkCodesError, setSparkCodesError] = useState('');
  const [currentDate, setCurrentDate] = useState(() => getUTCISODate());

  useEffect(() => {
    const refreshDate = () => {
      const nextDate = getUTCISODate();
      setCurrentDate((previousDate) => previousDate === nextDate ? previousDate : nextDate);
    };
    const intervalId = window.setInterval(refreshDate, 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  useEffect(() => {
    let isCurrent = true;
    listSparkCodesRecord()
      .then((records) => {
        if (isCurrent) setSparkCodes(records);
      })
      .catch((error) => {
        if (isCurrent) {
          setSparkCodesError(
            error instanceof Error ? error.message : 'Unable to load Spark Code authorizations.'
          );
        }
      })
      .finally(() => {
        if (isCurrent) setSparkCodesLoading(false);
      });
    return () => {
      isCurrent = false;
    };
  }, []);

  const buildDefaultForm = (): CampaignFormState => ({
    name: '',
    clientId: state.clients[0]?.id ?? '',
    startDate: REFERENCE_TODAY,
    endDate: '2027-01-31',
    intendedPlatforms: ['Meta Ads', 'Instagram'],
    intendedUsageTypes: ['paid advertising'],
    targetTerritory: 'United States',
    selectedAssetIds: [],
    notes: '',
  });

  const [form, setForm] = useState<CampaignFormState>(buildDefaultForm);

  const campaignReports = useMemo(() => {
    return state.campaigns.map((camp) => {
      const client = state.clients.find((c) => c.id === camp.clientId);
      const baseClearance = evaluateCampaignClearance(
        camp,
        state.contentAssets,
        state.creators,
        state.usageRights,
        state.settings.expiringSoonWindowDays,
        currentDate
      );
      const requiresSparkCode =
        camp.intendedPlatforms.includes('TikTok') &&
        camp.intendedUsageTypes.includes('paid advertising');
      const evidenceAssetChecks = baseClearance.assetChecks.map((check) => {
        const matchedRight = state.usageRights.find((right) => right.id === check.matchedRightId);
        const evidenceDocument = matchedRight?.documentId
          ? state.documents.find(
              (document) => document.id === matchedRight.documentId && !!document.storagePath
            )
          : undefined;
        const evidenceReference = matchedRight?.documentName || matchedRight?.permissionEvidence || '';
        return { ...check, evidenceDocument, evidenceReference };
      });
      const sparkCodeChecks = requiresSparkCode
        ? baseClearance.assetChecks.map((check) => {
            const linkedCodes = sparkCodes.filter(
              (code) =>
                code.contentAssetId === check.assetId &&
                (!check.matchedRightId || code.usageRightId === check.matchedRightId)
            );
            // Clearance is evaluated against the campaign's licensed date range.
            // A future-dated authorization can clear a future campaign before it becomes Active today.
            const validCode = linkedCodes.find(
              (code) =>
                code.status !== 'Revoked' &&
                isValidISODate(code.startDate) &&
                isValidISODate(code.expirationDate) &&
                code.startDate <= camp.startDate &&
                code.expirationDate >= camp.endDate
            );
            let reason = '';
            if (!validCode) {
              if (linkedCodes.length === 0) {
                reason = 'No Spark Code authorization is linked to the qualifying usage-right record.';
              } else if (linkedCodes.every((code) => code.status === 'Revoked')) {
                reason = 'All linked Spark Code authorizations have been revoked.';
              } else if (linkedCodes.every((code) => code.status === 'Expired' || code.expirationDate < camp.endDate)) {
                reason = 'No linked Spark Code remains valid through the campaign end date.';
              } else {
                reason = 'No active Spark Code covers the full campaign date range.';
              }
            }
            return { assetId: check.assetId, validCode, reason };
          })
        : [];
      const failedSparkCodeChecks = sparkCodeChecks.filter((check) => !check.validCode);
      const assetChecks = requiresSparkCode
        ? evidenceAssetChecks.map((check) => {
            const sparkCheck = sparkCodeChecks.find((item) => item.assetId === check.assetId);
            return sparkCheck?.reason
              ? { ...check, isCleared: false, reasons: [...check.reasons, sparkCheck.reason] }
              : check;
          })
        : evidenceAssetChecks;
      const clearance = {
        ...baseClearance,
        assetChecks,
        clearedCount: assetChecks.filter((check) => check.isCleared).length,
        isCleared: baseClearance.isCleared && failedSparkCodeChecks.length === 0,
        summaryReason:
          failedSparkCodeChecks.length > 0
            ? `${failedSparkCodeChecks.length} selected asset(s) need a valid TikTok Spark Code covering the campaign dates.`
            : baseClearance.summaryReason,
      };
      return {
        campaign: camp,
        effectiveStatus: getEffectiveCampaignStatus(camp, clearance.isCleared),
        clientName: client?.brandName ?? 'Unknown Client',
        clearance,
        requiresSparkCode,
        sparkCodeChecks,
      };
    });
  }, [
    state.campaigns,
    state.clients,
    state.contentAssets,
    state.creators,
    state.usageRights,
    state.documents,
    state.settings.expiringSoonWindowDays,
    sparkCodes,
    currentDate,
  ]);

  function getEffectiveCampaignStatus(
    campaign: Campaign,
    clearanceIsCleared: boolean
  ): Campaign['status'] {
    const today = currentDate;

    if (
      campaign.status === 'Cancelled' ||
      campaign.status === 'Archived' ||
      campaign.status === 'Completed' ||
      campaign.status === 'Planning' ||
      campaign.status === 'Awaiting Approval' ||
      campaign.status === 'Draft'
    ) {
      return campaign.status;
    }

    if (campaign.status === 'Paused') {
      return campaign.endDate < today ? 'Completed' : 'Paused';
    }

    if (campaign.status === 'Live') {
      return campaign.endDate < today ? 'Completed' : 'Live';
    }

    // A campaign that has not launched must stay out of Live/Completed until
    // every selected asset, permission, territory, date range and Spark Code is cleared.
    if (
      (campaign.status === 'Ready to Launch' || campaign.status === 'Scheduled') &&
      !clearanceIsCleared
    ) {
      return 'Ready to Launch';
    }

    if (campaign.endDate < today) return 'Completed';
    if (campaign.startDate > today) {
      return campaign.status === 'Scheduled' ? 'Scheduled' : 'Ready to Launch';
    }
    return 'Live';
  }

const activeCampaignReport = useMemo(
    () =>
      campaignReports.find((r) => r.campaign.id === selectedCampaignId) ??
      campaignReports[0] ??
      null,
    [campaignReports, selectedCampaignId]
  );

  const handleGenerateReport = (
    report: (typeof campaignReports)[number] | null = activeCampaignReport
  ) => {
    if (!report) return;
    if (report.requiresSparkCode && (sparkCodesLoading || sparkCodesError)) return;

    const { campaign, clientName, clearance, requiresSparkCode, sparkCodeChecks, effectiveStatus } = report;
    const clearanceCheckedAt = new Date().toLocaleString();
    const escapeHtml = (value: string) =>
      value.replace(/[&<>"']/g, (character) => {
        const entities: Record<string, string> = {
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        };
        return entities[character];
      });
    const generatedAt = new Date().toLocaleString();
    const assetRows = clearance.assetChecks.length
      ? clearance.assetChecks.map((check) => {
          const sparkCheck = sparkCodeChecks.find((item) => item.assetId === check.assetId);
          const sparkCodeText = requiresSparkCode
            ? sparkCheck?.validCode
              ? `Authorized · code ending ${sparkCheck.validCode.code.slice(-4)} · through ${formatDisplayDate(sparkCheck.validCode.expirationDate)}`
              : sparkCheck?.reason || 'Authorization not confirmed'
            : 'Not required for this campaign';
          const reasons = check.reasons.length
            ? `<ul>${check.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join('')}</ul>`
            : '<span class="ok">No clearance issues found</span>';
          const evidenceText = check.evidenceDocument
            ? `${check.evidenceDocument.title} (${check.evidenceDocument.fileName})`
            : check.evidenceReference
              ? `Manual reference: ${check.evidenceReference}`
              : 'No evidence reference linked';
          return `<tr>
            <td><strong>${escapeHtml(check.assetTitle)}</strong><br><span class="muted">Creator: ${escapeHtml(check.creatorName)}</span></td>
            <td><span class="status ${check.isCleared ? 'good' : 'bad'}">${check.isCleared ? 'Cleared' : 'Action Required'}</span></td>
            <td>${escapeHtml(check.effectiveStatus)}</td>
            <td>${escapeHtml(sparkCodeText)}</td>
            <td>${escapeHtml(evidenceText)}</td>
            <td>${reasons}</td>
          </tr>`;
        }).join('')
      : '<tr><td colspan="6">No content assets are assigned to this campaign.</td></tr>';

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Clearance Report - ${escapeHtml(campaign.name)}</title>
<style>
  body{font:14px/1.5 Arial,sans-serif;color:#172033;margin:36px auto;max-width:1100px;padding:0 24px}
  h1{font-size:25px;margin:0 0 5px}h2{font-size:16px;margin:26px 0 10px}
  .muted{color:#64748b;font-size:12px}.meta{color:#475569;margin:0 0 22px}
  .summary{padding:14px 16px;border:1px solid ${clearance.isCleared ? '#86efac' : '#fca5a5'};background:${clearance.isCleared ? '#f0fdf4' : '#fef2f2'};border-radius:8px}
  .status{display:inline-block;border-radius:20px;padding:3px 9px;font-size:11px;font-weight:700}
  .good{background:#dcfce7;color:#166534}.bad{background:#fee2e2;color:#991b1b}
  .details{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:18px 0}
  .detail{border:1px solid #e2e8f0;border-radius:7px;padding:10px}.detail small{display:block;color:#64748b}
  table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;vertical-align:top;padding:10px;border:1px solid #e2e8f0}
  th{background:#f8fafc}td ul{margin:0;padding-left:17px;color:#991b1b}td li{margin:0 0 4px}.ok{color:#166534}
  .notice{margin-top:24px;padding-top:12px;border-top:1px solid #e2e8f0;color:#64748b;font-size:11px}
  .print{margin:0 0 20px;padding:9px 14px;border:0;border-radius:6px;background:#4f46e5;color:#fff;font-weight:600;cursor:pointer}
  @media print{body{margin:0;max-width:none;padding:0}.print{display:none}h2{break-after:avoid}tr{break-inside:avoid}}
  @media(max-width:650px){.details{grid-template-columns:1fr}}
</style>
</head>
<body>
<button class="print" onclick="window.print()">Print / Save as PDF</button>
<h1>Campaign Clearance Report</h1>
<p class="meta">${escapeHtml(campaign.name)} · ${escapeHtml(clientName)}<br>Campaign lifecycle: ${escapeHtml(effectiveStatus)}<br>Clearance checked: ${escapeHtml(clearanceCheckedAt)} · Report generated: ${escapeHtml(generatedAt)}</p>
<div class="summary">
  <strong>${clearance.isCleared ? (effectiveStatus === 'Live' ? 'CURRENT CLEARANCE CHECK PASSED' : 'CLEARED FOR CAMPAIGN') : (effectiveStatus === 'Live' ? 'LIVE CAMPAIGN AT RISK · ACTION REQUIRED' : 'ACTION REQUIRED')}</strong>
  <div>${escapeHtml(clearance.summaryReason)}</div>
  <div class="muted">${clearance.clearedCount} of ${clearance.totalAssets} selected assets cleared</div>
</div>
<div class="details">
  <div class="detail"><small>Campaign dates</small>${escapeHtml(formatDisplayDate(campaign.startDate))} – ${escapeHtml(formatDisplayDate(campaign.endDate))}</div>
  <div class="detail"><small>Platforms</small>${escapeHtml(campaign.intendedPlatforms.join(', '))}</div>
  <div class="detail"><small>Usage and territory</small>${escapeHtml(campaign.intendedUsageTypes.join(', '))} · ${escapeHtml(campaign.targetTerritory)}</div>
</div>
<h2>Asset clearance details</h2>
<table>
<thead><tr><th>Content / Creator</th><th>Result</th><th>Permission status</th><th>TikTok Spark Code</th><th>Supporting evidence</th><th>Issues / Notes</th></tr></thead>
<tbody>${assetRows}</tbody>
</table>
<p class="notice">This report reflects the campaign and rights records available in Creator Rights Manager at the time it was generated. It is an operational summary, not a legal opinion or independent verification of creator consent, contract validity, or platform authorization.</p>
</body>
</html>`;

    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      setSuccessMessage('Allow pop-ups for this site to generate the clearance report.');
      return;
    }
    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();
    printWindow.focus();
  };

  const openAddModal = () => {
    if (!canWrite) return;
    setFormStep(1);
    setEditingCampaign(null);
    setForm(buildDefaultForm());
    setFormError('');
    setSuccessMessage('');
    setModalOpen(true);
  };

  const openEditModal = (camp: Campaign) => {
    if (!canWrite) return;
    setFormStep(1);
    setEditingCampaign(camp);
    setForm({
      name: camp.name,
      clientId: camp.clientId,
      startDate: camp.startDate,
      endDate: camp.endDate,
      intendedPlatforms: camp.intendedPlatforms,
      intendedUsageTypes: camp.intendedUsageTypes,
      targetTerritory: camp.targetTerritory,
      selectedAssetIds: camp.selectedAssetIds,
      notes: camp.notes,
    });
    setFormError('');
    setSuccessMessage('');
    setModalOpen(true);
  };

  const toggleFormPlatform = (p: Platform) => {
    setForm((prev) => ({
      ...prev,
      intendedPlatforms: prev.intendedPlatforms.includes(p)
        ? prev.intendedPlatforms.filter((item) => item !== p)
        : [...prev.intendedPlatforms, p],
    }));
  };

  const toggleFormUsage = (u: UsageType) => {
    setForm((prev) => ({
      ...prev,
      intendedUsageTypes: prev.intendedUsageTypes.includes(u)
        ? prev.intendedUsageTypes.filter((item) => item !== u)
        : [...prev.intendedUsageTypes, u],
    }));
  };

  const toggleFormAsset = (assetId: string) => {
    setForm((prev) => ({
      ...prev,
      selectedAssetIds: prev.selectedAssetIds.includes(assetId)
        ? prev.selectedAssetIds.filter((id) => id !== assetId)
        : [...prev.selectedAssetIds, assetId],
    }));
  };

  const handleContinue = () => {
    setFormError('');

    if (formStep === 1) {
      if (!form.name.trim()) {
        setFormError('Campaign name is required.');
        return;
      }
      if (!state.clients.some((client) => client.id === form.clientId)) {
        setFormError('Select a client from this organization.');
        return;
      }
    }

    if (formStep === 2) {
      if (
        !isValidISODate(form.startDate) ||
        !isValidISODate(form.endDate) ||
        form.endDate < form.startDate
      ) {
        setFormError('Valid campaign start and end dates are required.');
        return;
      }
      if (form.intendedPlatforms.length === 0 || form.intendedUsageTypes.length === 0) {
        setFormError('Select at least one intended platform and usage type.');
        return;
      }
    }

    if (formStep === 3) {
      const invalidAsset = form.selectedAssetIds.find((assetId) => {
        const asset = state.contentAssets.find((item) => item.id === assetId);
        return !asset || (asset.clientId !== '' && asset.clientId !== form.clientId);
      });
      if (invalidAsset) {
        setFormError('Selected assets must be unassigned or assigned to the campaign client.');
        return;
      }
    }

    setFormStep((step) => Math.min(4, step + 1));
  };

  const draftClearance = useMemo(
    () =>
      evaluateCampaignClearance(
        { ...form, id: editingCampaign?.id ?? 'draft-campaign', status: editingCampaign?.status ?? 'Draft' },
        state.contentAssets,
        state.creators,
        state.usageRights,
        state.settings.expiringSoonWindowDays,
        currentDate
      ),
    [
      currentDate,
      form,
      editingCampaign,
      state.contentAssets,
      state.creators,
      state.usageRights,
      state.settings.expiringSoonWindowDays,
    ]
  );

  const draftRequiresSparkCode =
    form.intendedPlatforms.includes('TikTok') &&
    form.intendedUsageTypes.includes('paid advertising');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canWrite) return;
    if (formStep < 4) {
      handleContinue();
      return;
    }
    if (isSaving) return;

    if (!form.name.trim()) {
      setFormError('Campaign name is required.');
      return;
    }
    if (!state.clients.some((client) => client.id === form.clientId)) {
      setFormError('Select a client from this organization.');
      return;
    }
    if (
      !isValidISODate(form.startDate) ||
      !isValidISODate(form.endDate) ||
      form.endDate < form.startDate
    ) {
      setFormError('Valid campaign start and end dates are required.');
      return;
    }
    if (form.intendedPlatforms.length === 0 || form.intendedUsageTypes.length === 0) {
      setFormError('Select at least one intended platform and usage type for clearance checks.');
      return;
    }

    const invalidAsset = form.selectedAssetIds.find((assetId) => {
      const asset = state.contentAssets.find((item) => item.id === assetId);
      return !asset || (asset.clientId !== '' && asset.clientId !== form.clientId);
    });
    if (invalidAsset) {
      setFormError('Selected assets must be unassigned or assigned to the campaign client.');
      return;
    }

    setIsSaving(true);
    setFormError('');
    try {
      if (editingCampaign) {
        await updateCampaign(editingCampaign.id, { ...form, status: editingCampaign.status, name: form.name.trim() });
        setSelectedCampaignId(editingCampaign.id);
        setSuccessMessage('Campaign updated successfully.');
      } else {
        const created = await addCampaign({ ...form, status: 'Draft', name: form.name.trim() });
        setSelectedCampaignId(created.id);
        setSuccessMessage('Campaign created successfully.');
      }
      setModalOpen(false);
    } catch (error) {
      setFormError(
        error instanceof Error ? error.message : 'Unable to save the campaign.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleCampaignWorkflowAction = async (campaign: Campaign, action: 'startPlanning' | 'submitForApproval' | 'pause' | 'resume' | 'complete' | 'cancel' | 'archive') => {
    if (!canWrite) return;
    if (action === 'archive' && !window.confirm('Archive this campaign after closeout?')) return;
    const nextStatus = {
      startPlanning: 'Planning',
      submitForApproval: 'Awaiting Approval',
      pause: 'Paused',
      resume: 'Ready to Launch',
      complete: 'Completed',
      cancel: 'Cancelled',
      archive: 'Archived',
    }[action] as Campaign['status'];
    try {
      if (action === 'archive') {
        if (campaign.status !== 'Completed' && campaign.status !== 'Cancelled') {
          await updateCampaign(campaign.id, { status: 'Completed' });
        }
        await updateCampaign(campaign.id, { status: 'Archived' });
      } else if (
        action === 'complete' &&
        (campaign.status === 'Ready to Launch' || campaign.status === 'Scheduled')
      ) {
        // Live is derived from dates and clearance; persist the valid lifecycle
        // path through Paused before marking an early-finished campaign Completed.
        await updateCampaign(campaign.id, { status: 'Paused' });
        await updateCampaign(campaign.id, { status: 'Completed' });
      } else {
        await updateCampaign(campaign.id, { status: nextStatus });
      }
      setSuccessMessage(action === 'archive'
        ? 'Campaign archived after closeout.'
        : 'Campaign workflow updated. Dates will control the automatic Live and Completed transitions.');
      setDeleteError('');
    } catch (error) {
      setSuccessMessage('');
      setDeleteError(error instanceof Error ? error.message : 'Could not update campaign workflow.');
    }
  };

  const handleDelete = async () => {
    if (!canWrite || !campaignToDelete || isDeleting) return;

    setIsDeleting(true);
    setDeleteError('');
    try {
      await deleteCampaign(campaignToDelete.id);
      const nextCampaign = state.campaigns.find(
        (campaign) => campaign.id !== campaignToDelete.id
      );
      setSelectedCampaignId(nextCampaign?.id ?? '');
      setSuccessMessage('Campaign deleted successfully.');
      setCampaignToDelete(null);
    } catch (error) {
      setDeleteError(
        error instanceof Error ? error.message : 'Unable to delete the campaign.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="crm-module-page space-y-7">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
            Campaigns &amp; Rights Clearance
          </h1>
          <p className="mt-0.5 text-xs text-slate-500">
            Verify every selected content asset covers platform, usage type, territory, and dates
            before launch.
          </p>
        </div>
        {canWrite && <button
          type="button"
          onClick={openAddModal}
          className="inline-flex items-center gap-1.5 rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 whitespace-nowrap w-fit"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>New Campaign</span>
        </button>}
      </div>

      {successMessage && (
        <div
          role="status"
          className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800"
        >
          {successMessage}
        </div>
      )}

      {campaignReports.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No campaigns created yet"
          description="Create a campaign and select content assets to run automated rights-clearance checks."
          {...(canWrite ? { actionLabel: 'New Campaign', onAction: openAddModal } : {})}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Campaign List */}
          <div className="lg:col-span-5 space-y-3">
            {campaignReports.map((report) => {
              const { campaign, clientName, clearance } = report;
              const isSelected = activeCampaignReport?.campaign.id === campaign.id;
              return (
                <div key={campaign.id} className="flex items-stretch gap-2">
                  <div
                    onClick={() => setSelectedCampaignId(campaign.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedCampaignId(campaign.id);
                      }
                    }}
                    className={`min-w-0 flex-1 cursor-pointer rounded-lg border p-4 transition-colors ${
                      isSelected
                        ? 'border-indigo-600 bg-indigo-50/30 ring-1 ring-indigo-600'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-slate-900 truncate">
                        {campaign.name}
                      </h3>
                      <p className="mt-0.5 text-xs text-slate-500">
                        {clientName} · {campaign.targetTerritory}
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <StatusTag status={report.effectiveStatus} compact />
                      <StatusTag status={clearance.isCleared ? 'Cleared' : 'Action Required'} compact />
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 text-[11px] text-slate-600">
                    <span className="font-mono tabular-nums">
                      {formatDisplayDate(campaign.startDate)} –{' '}
                      {formatDisplayDate(campaign.endDate)}
                    </span>
                    <span className="font-mono font-medium tabular-nums">
                      {clearance.clearedCount}/{clearance.totalAssets} assets cleared
                    </span>
                  </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleGenerateReport(report)}
                    disabled={report.requiresSparkCode && (sparkCodesLoading || !!sparkCodesError)}
                    aria-label={`Generate clearance report for ${campaign.name}`}
                    title="Generate clearance report"
                    className="self-start inline-flex shrink-0 items-center justify-center rounded-md border border-indigo-200 bg-indigo-50 p-2 text-indigo-700 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <FileText className="h-4 w-4" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* Selected Campaign Clearance Checklist */}
          {activeCampaignReport && (
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 px-6 py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h2 className="text-base font-bold text-slate-900">
                      {activeCampaignReport.campaign.name}
                    </h2>
                    <StatusTag status={activeCampaignReport.effectiveStatus} compact />
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    {activeCampaignReport.clientName} ·{' '}
                    <span className="font-mono tabular-nums">
                      {formatDisplayDate(activeCampaignReport.campaign.startDate)} –{' '}
                      {formatDisplayDate(activeCampaignReport.campaign.endDate)}
                    </span>
                  </p>
                </div>

                {activeCampaignReport.effectiveStatus === 'Paused' && !activeCampaignReport.clearance.isCleared && (
                  <span className="text-[11px] font-medium text-amber-700">Resolve clearance issues before resuming.</span>
                )}
                {canWrite && <>
                {activeCampaignReport.effectiveStatus === 'Draft' && <button type="button" onClick={() => void handleCampaignWorkflowAction(activeCampaignReport.campaign, 'startPlanning')} className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100">Start Planning</button>}
                {activeCampaignReport.effectiveStatus === 'Planning' && <button type="button" onClick={() => void handleCampaignWorkflowAction(activeCampaignReport.campaign, 'submitForApproval')} className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100">Submit for Approval</button>}
                {activeCampaignReport.effectiveStatus === 'Awaiting Approval' && <button type="button" onClick={() => void (async () => { try { await sendCampaignApprovalRequest(activeCampaignReport.campaign.id); setSuccessMessage('Campaign approval request sent. It will move to Ready to Launch only after the client approves.'); setDeleteError(''); } catch (error) { setDeleteError(error instanceof Error ? error.message : 'Could not send the client approval request.'); } })()} className="rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100">Send to Client for Approval</button>}
                {activeCampaignReport.effectiveStatus === 'Live' && <button type="button" onClick={() => void handleCampaignWorkflowAction(activeCampaignReport.campaign, 'pause')} className="rounded-md border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-700 hover:bg-amber-100">Pause Campaign</button>}
                {activeCampaignReport.effectiveStatus === 'Paused' && activeCampaignReport.clearance.isCleared && <button type="button" onClick={() => void handleCampaignWorkflowAction(activeCampaignReport.campaign, 'resume')} className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700 hover:bg-emerald-100">Resume Campaign</button>}
                {['Live', 'Paused'].includes(activeCampaignReport.effectiveStatus) && <button type="button" onClick={() => void handleCampaignWorkflowAction(activeCampaignReport.campaign, 'complete')} className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">Complete</button>}
                {!['Completed', 'Cancelled', 'Archived'].includes(activeCampaignReport.effectiveStatus) && <button type="button" onClick={() => void handleCampaignWorkflowAction(activeCampaignReport.campaign, 'cancel')} className="rounded-md border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100">Cancel</button>}

                </>}
                <button
                  type="button"
                  onClick={() => handleGenerateReport()}
                  disabled={activeCampaignReport.requiresSparkCode && (sparkCodesLoading || !!sparkCodesError)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Generate Report</span>
                </button>
                {canWrite && <>
                <button
                  type="button"
                  onClick={() => openEditModal(activeCampaignReport.campaign)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <Edit2 className="h-3.5 w-3.5" />
                  <span>Edit Campaign</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDeleteError('');
                    setSuccessMessage('');
                    setCampaignToDelete(activeCampaignReport.campaign);
                  }}
                  aria-label={`Delete ${activeCampaignReport.campaign.name}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Delete Campaign</span>
                </button>
                </>} 

              </div>

              <div className="p-6 space-y-5">
                {/* Clearance Banner */}
                <div
                  className={`flex items-start gap-3 rounded-md border p-4 ${
                    activeCampaignReport.clearance.isCleared
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-red-200 bg-red-50 text-red-900'
                  }`}
                >
                  {activeCampaignReport.clearance.isCleared ? (
                    <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-700" />
                  ) : (
                    <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-700" />
                  )}
                  <div>
                    <p className="text-sm font-semibold">
                      {activeCampaignReport.clearance.isCleared
                        ? activeCampaignReport.effectiveStatus === 'Live'
                          ? 'Current Clearance Check Passed'
                          : 'Cleared for Campaign Launch'
                        : activeCampaignReport.effectiveStatus === 'Live'
                          ? 'Live Campaign at Risk — Action Required'
                          : 'Clearance Blocked — Action Required'}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed">
                      {activeCampaignReport.effectiveStatus === 'Live' && !activeCampaignReport.clearance.isCleared
                        ? `The campaign remains marked Live, but its current rights check has failed. Review the issues below and decide whether to pause the campaign. ${activeCampaignReport.clearance.summaryReason}`
                        : activeCampaignReport.clearance.summaryReason}
                    </p>
                  </div>
                </div>

                {/* Intended Usage Parameters */}
                <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50/70 p-4 text-xs sm:grid-cols-3">
                  <div>
                    <p className="text-slate-500">Intended Platforms</p>
                    <p className="mt-1 font-medium text-slate-900">
                      {activeCampaignReport.campaign.intendedPlatforms.join(', ')}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Intended Usage</p>
                    <p className="mt-1 font-medium capitalize text-slate-900">
                      {activeCampaignReport.campaign.intendedUsageTypes.join(', ')}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-500">Target Territory</p>
                    <p className="mt-1 font-medium text-slate-900">
                      {activeCampaignReport.campaign.targetTerritory}
                    </p>
                  </div>
                </div>

                {activeCampaignReport.requiresSparkCode && (
                  <div>
                    <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-500">
                      TikTok Spark Code Authorization
                    </h3>
                    {sparkCodesLoading ? (
                      <p className="rounded-md border border-slate-200 p-3 text-xs text-slate-500">
                        Loading Spark Code authorizations...
                      </p>
                    ) : sparkCodesError ? (
                      <p role="alert" className="rounded-md border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                        {sparkCodesError} Clearance cannot be confirmed until authorizations load.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
                        {activeCampaignReport.sparkCodeChecks.map((check) => {
                          const code = check.validCode;
                          return (
                            <div key={check.assetId} className="flex flex-wrap items-center justify-between gap-2 p-3">
                              <div>
                                <p className="text-xs font-medium text-slate-900">
                                  {activeCampaignReport.clearance.assetChecks.find((item) => item.assetId === check.assetId)?.assetTitle ?? 'Content asset'}
                                </p>
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  {code
                                    ? `Code ending ${code.code.slice(-4)} · Valid through ${formatDisplayDate(code.expirationDate)}`
                                    : check.reason}
                                </p>
                              </div>
                              <StatusTag status={code ? 'Cleared' : 'Action Required'} compact />
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Per-Asset Rights Clearance Checklist */}
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 mb-3">
                    Asset-by-Asset Clearance Checklist
                  </h3>
                  {activeCampaignReport.clearance.assetChecks.length === 0 ? (
                    <p className="rounded-md border border-dashed border-slate-300 p-4 text-xs text-slate-500">
                      No content assets are assigned to this campaign. Click Edit Campaign to select
                      assets.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
                      {activeCampaignReport.clearance.assetChecks.map((check) => (
                        <div key={check.assetId} className="p-4">
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex items-start gap-2.5">
                              {check.isCleared ? (
                                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                              ) : (
                                <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                              )}
                              <div>
                                <p className="text-xs font-semibold text-slate-900">
                                  {check.assetTitle}
                                </p>
                                <p className="mt-0.5 text-[11px] text-slate-500">
                                  Creator: {check.creatorName}
                                </p>
                                <p className="mt-1 text-[11px] text-slate-600">
                                  Evidence: {check.evidenceDocument
                                    ? `${check.evidenceDocument.title} · ${check.evidenceDocument.fileName}`
                                    : check.evidenceReference
                                      ? `Manual reference: ${check.evidenceReference}`
                                      : 'No evidence reference linked'}
                                </p>
                              </div>
                            </div>
                            <StatusTag
                              status={check.isCleared ? 'Cleared' : check.effectiveStatus}
                              compact
                            />
                          </div>

                          {!check.isCleared && check.reasons.length > 0 && (
                            <ul className="mt-2.5 ml-6.5 list-disc space-y-1 text-xs text-red-700">
                              {check.reasons.map((reason) => (
                                <li key={reason}>{reason}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <CampaignOperationsPanel campaignId={activeCampaignReport.campaign.id} campaignStatus={activeCampaignReport.campaign.status} effectiveStatus={activeCampaignReport.effectiveStatus} startDate={activeCampaignReport.campaign.startDate} endDate={activeCampaignReport.campaign.endDate} clearanceIsCleared={activeCampaignReport.clearance.isCleared} canWrite={canWrite} onArchive={() => void handleCampaignWorkflowAction(activeCampaignReport.campaign, 'archive')} />
              </div>
            </div>
          )}
        </div>
      )}

      {/* Create / Edit Campaign Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => {
          if (!isSaving) setModalOpen(false);
        }}
        title={editingCampaign ? `Edit ${editingCampaign.name}` : 'Create Campaign'}
        subtitle="Clearance is calculated automatically against all selected content assets"
        maxWidthClass="max-w-2xl"
      >
        <form onSubmit={handleSave} className="space-y-5 text-xs">
          {formError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {formError}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>{'Step ' + formStep + ' of 4'}</span>
              <span>{['Campaign details', 'Usage scope', 'Content assets', 'Clearance review'][formStep - 1]}</span>
            </div>
            <div className="flex gap-1.5" aria-label="Campaign setup progress">
              {[1, 2, 3, 4].map((step) => (
                <div
                  key={step}
                  className={'h-1.5 flex-1 rounded-full ' + (step <= formStep ? 'bg-indigo-600' : 'bg-slate-200')}
                />
              ))}
            </div>
          </div>

          {formStep === 1 && (
            <div className="space-y-4">
              <div>
                <h3 className="font-semibold text-sm text-slate-900">Campaign details</h3>
                <p className="mt-1 text-slate-500">Set the campaign name and the client it belongs to.</p>
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Campaign Name *</label>
                <input
                  type="text"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="e.g., Q1 Paid Social Acquisition"
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block font-medium text-slate-700">Brand Client *</label>
                <select
                  value={form.clientId}
                  onChange={(e) => setForm({ ...form, clientId: e.target.value })}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
                >
                  {state.clients.map((client) => (
                    <option key={client.id} value={client.id}>{client.brandName}</option>
                  ))}
                </select>
              </div>
            </div>
          )}

          {formStep === 2 && (
            <div className="space-y-4">
              <div>
                <h3 className="font-semibold text-sm text-slate-900">Dates and usage scope</h3>
                <p className="mt-1 text-slate-500">Define where and how the selected content is intended to run.</p>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-medium text-slate-700">Start Date *</label>
                  <input
                    type="date"
                    value={form.startDate}
                    onChange={(e) => setForm({ ...form, startDate: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-medium text-slate-700">End Date *</label>
                  <input
                    type="date"
                    value={form.endDate}
                    onChange={(e) => setForm({ ...form, endDate: e.target.value })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block font-medium text-slate-700">Target Territory</label>
                  <select
                    value={form.targetTerritory}
                    onChange={(e) => setForm({ ...form, targetTerritory: e.target.value as Territory })}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
                  >
                    {TERRITORIES.map((territory) => (
                      <option key={territory} value={territory}>{territory}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="mb-1.5 block font-medium text-slate-700">Intended Platforms *</label>
                <div className="flex flex-wrap gap-1.5">
                  {PLATFORMS.map((platform) => {
                    const selected = form.intendedPlatforms.includes(platform);
                    return (
                      <button
                        key={platform}
                        type="button"
                        onClick={() => toggleFormPlatform(platform)}
                        className={'rounded border px-2.5 py-1 text-xs font-medium ' + (selected ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50')}
                      >
                        {platform}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div>
                <label className="mb-1.5 block font-medium text-slate-700">Intended Usage Types *</label>
                <div className="flex flex-wrap gap-1.5">
                  {USAGE_TYPES.map((usage) => {
                    const selected = form.intendedUsageTypes.includes(usage);
                    return (
                      <button
                        key={usage}
                        type="button"
                        onClick={() => toggleFormUsage(usage)}
                        className={'rounded border px-2.5 py-1 text-xs font-medium capitalize ' + (selected ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50')}
                      >
                        {usage}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {formStep === 3 && (
            <div className="space-y-3">
              <div>
                <h3 className="font-semibold text-sm text-slate-900">Select content assets</h3>
                <p className="mt-1 text-slate-500">Choose assets assigned to this client. You can continue without assets and add them later.</p>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-medium text-slate-700">Available content</span>
                <span className="text-slate-500">{form.selectedAssetIds.length} selected</span>
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 rounded-md border border-slate-200">
                {state.contentAssets.filter((asset) => !asset.clientId || asset.clientId === form.clientId || form.selectedAssetIds.includes(asset.id)).length === 0 ? (
                  <p className="px-3 py-6 text-center text-slate-500">No content assets are available for this client yet.</p>
                ) : (
                  state.contentAssets.filter((asset) => !asset.clientId || asset.clientId === form.clientId || form.selectedAssetIds.includes(asset.id)).map((asset) => {
                    const creator = state.creators.find((item) => item.id === asset.creatorId);
                    const checked = form.selectedAssetIds.includes(asset.id);
                    const matchesClient = !asset.clientId || asset.clientId === form.clientId;
                    return (
                      <label key={asset.id} className="flex cursor-pointer items-center justify-between gap-3 px-3 py-2.5 hover:bg-slate-50">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleFormAsset(asset.id)}
                            className="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-600"
                          />
                          <div className="min-w-0">
                            <p className="truncate font-medium text-slate-900">{asset.title}</p>
                            <p className="text-[11px] text-slate-500">{creator?.fullName ?? 'Unknown Creator'}</p>
                            {!matchesClient && <p className="text-[11px] text-red-600">Assigned to another client. Unselect to continue.</p>}
                          </div>
                        </div>
                        <span className="whitespace-nowrap text-[11px] text-slate-400">{asset.platform}</span>
                      </label>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {formStep === 4 && (
            <div className="space-y-4">
              <div>
                <h3 className="font-semibold text-sm text-slate-900">Clearance review</h3>
                <p className="mt-1 text-slate-500">Review the campaign setup and current rights records before saving.</p>
              </div>
              <div className="grid grid-cols-2 gap-3 rounded-md border border-slate-200 p-3">
                <div><p className="text-slate-500">Campaign</p><p className="mt-1 font-medium text-slate-900">{form.name || 'Untitled campaign'}</p></div>
                <div><p className="text-slate-500">Client</p><p className="mt-1 font-medium text-slate-900">{state.clients.find((client) => client.id === form.clientId)?.brandName ?? 'Not selected'}</p></div>
                <div><p className="text-slate-500">Campaign dates</p><p className="mt-1 font-medium text-slate-900">{formatDisplayDate(form.startDate)} – {formatDisplayDate(form.endDate)}</p></div>
                <div><p className="text-slate-500">Territory</p><p className="mt-1 font-medium text-slate-900">{form.targetTerritory}</p></div>
                <div><p className="text-slate-500">Platforms</p><p className="mt-1 font-medium text-slate-900">{form.intendedPlatforms.join(', ') || 'None selected'}</p></div>
                <div><p className="text-slate-500">Usage types</p><p className="mt-1 font-medium capitalize text-slate-900">{form.intendedUsageTypes.join(', ') || 'None selected'}</p></div>
              </div>
              <div className="rounded-md border border-slate-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-medium text-slate-900">Selected assets</p>
                  <span className="text-slate-500">{form.selectedAssetIds.length} selected</span>
                </div>
                {form.selectedAssetIds.length === 0 ? (
                  <p className="mt-2 text-slate-500">No assets selected. Clearance will remain incomplete until assets are added.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">Current rights-record check</span>
                      <span className={draftClearance.isCleared ? 'font-semibold text-emerald-700' : 'font-semibold text-amber-700'}>
                        {draftClearance.clearedCount} / {draftClearance.totalAssets} cleared
                      </span>
                    </div>
                    {draftClearance.assetChecks.map((check) => (
                      <div key={check.assetId} className="flex items-start justify-between gap-3 border-t border-slate-100 pt-2">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-900">{check.assetTitle}</p>
                          <p className="text-[11px] text-slate-500">{check.creatorName} · {check.effectiveStatus}</p>
                          {check.reasons.length > 0 && <p className="mt-1 text-[11px] text-amber-700">{check.reasons.join(' ')}</p>}
                        </div>
                        <span className={check.isCleared ? 'text-emerald-700' : 'text-amber-700'}>
                          {check.isCleared ? 'Cleared' : 'Needs review'}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
              {draftRequiresSparkCode && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-amber-800">
                  TikTok paid advertising also requires an active Spark Code authorization covering the full campaign dates. This is included in the saved campaign clearance report.
                </div>
              )}
              <p className="text-[11px] text-slate-500">
                This review reflects records entered in Creator Rights Manager. It does not independently verify creator consent, contracts, or legal permission.
              </p>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-4">
            <div>
              {formStep > 1 && (
                <button
                  type="button"
                  disabled={isSaving}
                  onClick={() => { setFormError(''); setFormStep((step) => Math.max(1, step - 1)); }}
                  className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
                >
                  Back
                </button>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={isSaving}
                onClick={() => setModalOpen(false)}
                className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isSaving ? 'Saving...' : formStep < 4 ? 'Continue' : editingCampaign ? 'Save Campaign' : 'Create Campaign'}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={campaignToDelete !== null}
        onClose={() => {
          if (!isDeleting) setCampaignToDelete(null);
        }}
        title="Delete campaign?"
        subtitle="This action cannot be undone"
        maxWidthClass="max-w-md"
      >
        <div className="space-y-4 text-xs">
          <p className="text-slate-700">
            Delete <span className="font-semibold">{campaignToDelete?.name}</span> and its{' '}
            {campaignToDelete?.selectedAssetIds.length ?? 0} asset assignment(s)? The linked
            content assets and usage-rights records will not be deleted. Other dependent records
            may prevent deletion.
          </p>
          {deleteError && (
            <div
              role="alert"
              className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800"
            >
              {deleteError}
            </div>
          )}
          <div className="flex justify-end gap-2.5">
            <button
              type="button"
              disabled={isDeleting}
              onClick={() => setCampaignToDelete(null)}
              className="rounded-md border border-slate-300 px-4 py-2 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={isDeleting}
              onClick={handleDelete}
              className="rounded-md bg-red-600 px-4 py-2 font-semibold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isDeleting ? 'Deleting...' : 'Delete Campaign'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};
