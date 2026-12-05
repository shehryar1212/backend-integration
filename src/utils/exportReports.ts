import {
  AssetClearanceCheck,
  Campaign,
  Client,
  ContentAsset,
  Creator,
  DocumentRecord,
  PermissionStatus,
  SparkCode,
  UsageRight,
} from '../types/domain';
import { formatDisplayDate } from './rightsEngine';

export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (character) => {
    const entities: Record<string, string> = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;',
    };
    return entities[character] ?? character;
  });
}

function sanitizeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const trimmedStart = raw.replace(/^[\s\uFEFF\xA0]+/, '');
  const neutralized = /^[=+\-@\t\r]/.test(trimmedStart) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function downloadCsv(
  filename: string,
  headers: string[],
  rows: Array<Array<string | number | boolean | null | undefined>>
): void {
  const lines = [
    headers.map(sanitizeCsvCell).join(','),
    ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
  ];
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export interface UsageRightsCertificateInput {
  agencyName: string;
  referenceId: string;
  clientName: string;
  creatorName: string;
  creatorEmail?: string;
  assetTitle: string;
  assetUrl?: string;
  permissionType: string;
  effectiveStatus: string;
  platforms: string[];
  usageTypes: string[];
  territory: string;
  startDate: string;
  expirationDate: string;
  exclusivityTerms?: string;
  usageRestrictions?: string;
  permissionEvidence?: string;
  documentName?: string;
  approvalStatus?: string;
  approvalRespondedAt?: string | null;
  approvalNote?: string | null;
}

function toAsciiSafe(text: string): string {
  return text
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022|\u00B7/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function escapePdfText(text: string): string {
  return toAsciiSafe(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapText(text: string, maxChars: number): string[] {
  const clean = toAsciiSafe(text).replace(/\s+/g, ' ').trim();
  if (!clean) return ['—'];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if (!current) {
      if (word.length <= maxChars) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxChars) {
          lines.push(word.slice(i, i + maxChars));
        }
      }
      continue;
    }
    if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (word.length <= maxChars) {
        current = word;
      } else {
        for (let i = 0; i < word.length; i += maxChars) {
          const chunk = word.slice(i, i + maxChars);
          if (i + maxChars >= word.length) {
            current = chunk;
          } else {
            lines.push(chunk);
            current = '';
          }
        }
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates a standards-compliant, text-searchable PDF 1.4 Blob for a Usage Rights Certificate.
 * Compatible with Supabase Storage `application/pdf` upload rules without external dependencies.
 */
export function buildUsageRightsCertificatePdf(input: UsageRightsCertificateInput): Blob {
  const issuedAt = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const commands: string[] = [];

  // Header band (#1d4ed8)
  commands.push('0.114 0.306 0.847 rg');
  commands.push('0 712 612 80 re f');

  // Header text (white)
  commands.push('1 1 1 rg');
  commands.push('BT /F2 9 Tf 48 764 Td (' + escapePdfText(input.agencyName.toUpperCase() + '  |  RIGHTS LEDGER') + ') Tj ET');
  commands.push('BT /F2 19 Tf 48 738 Td (' + escapePdfText('Certificate of Creator Usage Rights') + ') Tj ET');
  commands.push('BT /F1 9 Tf 48 721 Td (' + escapePdfText('Ref: ' + input.referenceId + '   Issued: ' + issuedAt) + ') Tj ET');

  // Summary box (#f2f6ff fill, #bfdbfe border)
  commands.push('0.949 0.965 1.000 rg');
  commands.push('48 634 516 58 re f');
  commands.push('0.749 0.859 0.996 RG 0.8 w');
  commands.push('48 634 516 58 re S');

  commands.push('0.059 0.114 0.227 rg');
  commands.push('BT /F2 10 Tf 62 674 Td (' + escapePdfText('Asset: ' + input.assetTitle) + ') Tj ET');
  commands.push('BT /F1 9.5 Tf 62 657 Td (' + escapePdfText('Brand Client: ' + input.clientName + '   |   Creator: ' + input.creatorName + (input.creatorEmail ? ' (' + input.creatorEmail + ')' : '')) + ') Tj ET');
  commands.push('BT /F2 9.5 Tf 62 642 Td (' + escapePdfText('Status: ' + input.effectiveStatus + '   |   License Term: ' + formatDisplayDate(input.startDate) + ' to ' + formatDisplayDate(input.expirationDate)) + ') Tj ET');

  let y = 606;
  const rows: Array<[string, string]> = [
    ['Permission Type', input.permissionType || 'Not specified'],
    ['Allowed Platforms', input.platforms.length ? input.platforms.join(', ') : 'Not specified'],
    ['Permitted Usage', input.usageTypes.length ? input.usageTypes.join(', ') : 'Not specified'],
    ['Territory', input.territory || 'Not specified'],
    ['Exclusivity Terms', input.exclusivityTerms?.trim() || 'None specified'],
    ['Usage Restrictions', input.usageRestrictions?.trim() || 'None recorded'],
    ['Source Asset URL', input.assetUrl?.trim() || 'Not recorded'],
    ['Document / Evidence', [input.documentName, input.permissionEvidence].filter(Boolean).join(' | ') || 'Recorded in workspace'],
    [
      'Creator Approval',
      input.approvalStatus
        ? `${input.approvalStatus.toUpperCase()}${input.approvalRespondedAt ? ' on ' + new Date(input.approvalRespondedAt).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : ''}${input.approvalNote ? ' - Note: ' + input.approvalNote : ''}`
        : 'Recorded by agency workspace',
    ],
  ];

  for (const [label, value] of rows) {
    if (y < 96) break;
    commands.push('0.392 0.455 0.545 rg');
    commands.push(`BT /F2 9 Tf 48 ${y} Td (${escapePdfText(label)}) Tj ET`);

    const wrapped = wrapText(value, 64);
    commands.push('0.059 0.114 0.227 rg');
    for (let i = 0; i < wrapped.length && y - i * 13 >= 84; i++) {
      commands.push(`BT /F1 9.5 Tf 178 ${y - i * 13} Td (${escapePdfText(wrapped[i])}) Tj ET`);
    }
    const rowHeight = Math.max(20, wrapped.length * 13 + 8);
    const dividerY = y - rowHeight + 8;
    commands.push('0.886 0.910 0.941 RG 0.5 w');
    commands.push(`48 ${dividerY} m 564 ${dividerY} l S`);
    y -= rowHeight + 4;
  }

  // Footer disclaimer
  commands.push('0.392 0.455 0.545 rg');
  commands.push(
    `BT /F1 8 Tf 48 54 Td (${escapePdfText('Generated by ' + input.agencyName + ' via Creator Rights Manager. Operational licensing ledger summary; verify underlying contract signatures where legally required.')}) Tj ET`
  );

  const streamContent = commands.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n',
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamContent.length} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(pdf.length);
    pdf += obj;
  }
  const xrefStart = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return new Blob([pdf], { type: 'application/pdf' });
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function openPrintableUsageRightsCertificate(input: UsageRightsCertificateInput): boolean {
  const win = window.open('', '_blank');
  if (!win) return false;
  const generatedAt = new Date().toLocaleString();
  const statusGood = input.effectiveStatus === 'Active' || input.effectiveStatus === 'Cleared' || input.approvalStatus === 'approved';
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Rights Certificate - ${escapeHtml(input.assetTitle)}</title>
<style>
  body{font:14px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f1d3a;margin:32px auto;max-width:860px;padding:0 24px;background:#fff}
  .toolbar{display:flex;gap:10px;margin-bottom:20px}
  .btn{padding:9px 15px;border-radius:6px;border:0;background:#1d4ed8;color:#fff;font-weight:600;font-size:13px;cursor:pointer}
  .sheet{border:1px solid #cbd5e1;border-radius:12px;overflow:hidden}
  .banner{background:linear-gradient(135deg,#0f3596,#1d4ed8);color:#fff;padding:28px 32px}
  .eyebrow{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#dbeafe;font-weight:700;margin:0 0 6px}
  h1{margin:0;font-size:24px;letter-spacing:-.02em}
  .sub{margin:6px 0 0;font-size:12px;color:#dbeafe;font-family:ui-monospace,SFMono-Regular,monospace}
  .body{padding:28px 32px}
  .hero-box{display:grid;grid-template-columns:1fr auto;gap:16px;align-items:center;background:#f2f6ff;border:1px solid #bfdbfe;border-radius:8px;padding:16px 18px;margin-bottom:22px}
  .badge{display:inline-block;padding:5px 11px;border-radius:6px;font-size:12px;font-weight:700;background:${statusGood ? '#ecfdf5' : '#fef2f2'};color:${statusGood ? '#065f46' : '#991b1b'};border:1px solid ${statusGood ? '#a7f3d0' : '#fecaca'}}
  dl{margin:0;border:1px solid #e2e8f0;border-radius:8px;padding:0 18px}
  .row{display:grid;grid-template-columns:190px 1fr;gap:12px;padding:12px 0;border-bottom:1px solid #e2e8f0;font-size:13px}
  .row:last-child{border-bottom:0}
  dt{color:#64748b;font-weight:600}
  dd{margin:0;color:#0f1d3a;word-break:break-word}
  .footer{margin-top:20px;font-size:11px;color:#64748b}
  @media print{.toolbar{display:none}body{margin:0;padding:0;max-width:none}}
  @media(max-width:600px){.row,.hero-box{grid-template-columns:1fr}}
</style>
</head>
<body>
<div class="toolbar"><button class="btn" onclick="window.print()">Print / Save as PDF</button></div>
<div class="sheet">
  <div class="banner">
    <p class="eyebrow">${escapeHtml(input.agencyName)} · Usage Rights Certificate</p>
    <h1>Certificate of Creator Usage Rights</h1>
    <p class="sub">Reference ${escapeHtml(input.referenceId)} · Issued ${escapeHtml(generatedAt)}</p>
  </div>
  <div class="body">
    <div class="hero-box">
      <div>
        <div style="font-size:16px;font-weight:700">${escapeHtml(input.assetTitle)}</div>
        <div style="font-size:13px;color:#475569;margin-top:2px">Client: ${escapeHtml(input.clientName)} · Creator: ${escapeHtml(input.creatorName)}${input.creatorEmail ? ` (${escapeHtml(input.creatorEmail)})` : ''}</div>
      </div>
      <span class="badge">${escapeHtml(input.effectiveStatus)}</span>
    </div>
    <dl>
      <div class="row"><dt>Permission Type</dt><dd>${escapeHtml(input.permissionType)}</dd></div>
      <div class="row"><dt>Allowed Platforms</dt><dd>${escapeHtml(input.platforms.join(', ') || 'Not specified')}</dd></div>
      <div class="row"><dt>Permitted Usage</dt><dd style="text-transform:capitalize">${escapeHtml(input.usageTypes.join(', ') || 'Not specified')}</dd></div>
      <div class="row"><dt>Territory</dt><dd>${escapeHtml(input.territory || 'Not specified')}</dd></div>
      <div class="row"><dt>License Term</dt><dd>${escapeHtml(formatDisplayDate(input.startDate))} – ${escapeHtml(formatDisplayDate(input.expirationDate))}</dd></div>
      <div class="row"><dt>Exclusivity Terms</dt><dd>${escapeHtml(input.exclusivityTerms || 'None recorded')}</dd></div>
      <div class="row"><dt>Usage Restrictions</dt><dd>${escapeHtml(input.usageRestrictions || 'None recorded')}</dd></div>
      <div class="row"><dt>Asset Source URL</dt><dd>${escapeHtml(input.assetUrl || 'Not recorded')}</dd></div>
      <div class="row"><dt>Document / Evidence</dt><dd>${escapeHtml([input.documentName, input.permissionEvidence].filter(Boolean).join(' · ') || 'Recorded in workspace')}</dd></div>
      <div class="row"><dt>Creator Approval Record</dt><dd>${escapeHtml(
        input.approvalStatus
          ? `${input.approvalStatus.toUpperCase()}${input.approvalRespondedAt ? ` (${new Date(input.approvalRespondedAt).toLocaleString()})` : ''}${input.approvalNote ? ` — Note: ${input.approvalNote}` : ''}`
          : 'Maintained in agency workspace'
      )}</dd></div>
    </dl>
    <p class="footer">Issued by ${escapeHtml(input.agencyName)} via Creator Rights Manager. This certificate summarizes the active permission metadata and approval timestamps stored in the agency workspace.</p>
  </div>
</div>
</body>
</html>`;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  return true;
}

export interface CampaignReportPayload {
  agencyName: string;
  campaign: Campaign;
  clientName: string;
  isCleared: boolean;
  clearedCount: number;
  totalAssets: number;
  summaryReason: string;
  requiresSparkCode: boolean;
  assetChecks: Array<
    AssetClearanceCheck & {
      evidenceDocument?: DocumentRecord;
      evidenceReference?: string;
    }
  >;
  sparkCodeChecks: Array<{
    assetId: string;
    validCode?: SparkCode;
    reason: string;
  }>;
  creators: Creator[];
  assets: ContentAsset[];
}

export function openPrintableCampaignReport(payload: CampaignReportPayload): boolean {
  const { agencyName, campaign, clientName, isCleared, clearedCount, totalAssets, summaryReason, requiresSparkCode, assetChecks, sparkCodeChecks, creators, assets } = payload;
  const generatedAt = new Date().toLocaleString();
  const assetRows = assetChecks.length
    ? assetChecks
        .map((check) => {
          const sparkCheck = sparkCodeChecks.find((item) => item.assetId === check.assetId);
          const asset = assets.find((item) => item.id === check.assetId);
          const creator = creators.find((item) => item.id === asset?.creatorId);
          const handles = [
            creator?.socialHandles.instagram ? `IG: ${creator.socialHandles.instagram}` : '',
            creator?.socialHandles.tiktok ? `TT: ${creator.socialHandles.tiktok}` : '',
          ]
            .filter(Boolean)
            .join(' · ');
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
            <td><strong>${escapeHtml(check.assetTitle)}</strong><br><span class="muted">Creator: ${escapeHtml(check.creatorName)}${handles ? ` (${escapeHtml(handles)})` : ''}</span></td>
            <td><span class="status ${check.isCleared ? 'good' : 'bad'}">${check.isCleared ? 'Cleared' : 'Action Required'}</span></td>
            <td>${escapeHtml(check.effectiveStatus)}</td>
            <td>${escapeHtml(sparkCodeText)}</td>
            <td>${escapeHtml(evidenceText)}</td>
            <td>${reasons}</td>
          </tr>`;
        })
        .join('')
    : '<tr><td colspan="6">No content assets are assigned to this campaign.</td></tr>';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Clearance Report - ${escapeHtml(campaign.name)}</title>
<style>
  body{font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f1d3a;margin:36px auto;max-width:1100px;padding:0 24px}
  .agency{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#1d4ed8;margin:0 0 4px}
  h1{font-size:25px;margin:0 0 5px}h2{font-size:16px;margin:26px 0 10px}
  .muted{color:#64748b;font-size:12px}.meta{color:#475569;margin:0 0 22px}
  .summary{padding:14px 16px;border:1px solid ${isCleared ? '#86efac' : '#fca5a5'};background:${isCleared ? '#f0fdf4' : '#fef2f2'};border-radius:8px}
  .status{display:inline-block;border-radius:6px;padding:3px 9px;font-size:11px;font-weight:700}
  .good{background:#dcfce7;color:#166534}.bad{background:#fee2e2;color:#991b1b}
  .details{display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:18px 0}
  .detail{border:1px solid #e2e8f0;border-radius:7px;padding:10px;background:#f8faff}.detail small{display:block;color:#64748b}
  table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;vertical-align:top;padding:10px;border:1px solid #e2e8f0}
  th{background:#f2f6ff;color:#334155}td ul{margin:0;padding-left:17px;color:#991b1b}td li{margin:0 0 4px}.ok{color:#166534}
  .notice{margin-top:24px;padding-top:12px;border-top:1px solid #e2e8f0;color:#64748b;font-size:11px}
  .print{margin:0 0 20px;padding:9px 14px;border:0;border-radius:6px;background:#1d4ed8;color:#fff;font-weight:600;cursor:pointer}
  @media print{body{margin:0;max-width:none;padding:0}.print{display:none}h2{break-after:avoid}tr{break-inside:avoid}}
  @media(max-width:650px){.details{grid-template-columns:1fr}}
</style>
</head>
<body>
<button class="print" onclick="window.print()">Print / Save as PDF</button>
<p class="agency">${escapeHtml(agencyName)} · Campaign Clearance Pack</p>
<h1>Campaign Clearance Report</h1>
<p class="meta">${escapeHtml(campaign.name)} · ${escapeHtml(clientName)}<br>Generated ${escapeHtml(generatedAt)}</p>
<div class="summary">
  <strong>${isCleared ? 'CLEARED FOR LAUNCH' : 'ACTION REQUIRED'}</strong>
  <div>${escapeHtml(summaryReason)}</div>
  <div class="muted">${clearedCount} of ${totalAssets} selected assets cleared</div>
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
<p class="notice">Prepared by ${escapeHtml(agencyName)} using Creator Rights Manager. This report reflects the campaign and rights records stored in the workspace at the time it was generated.</p>
</body>
</html>`;

  const printWindow = window.open('', '_blank');
  if (!printWindow) return false;
  printWindow.document.open();
  printWindow.document.write(html);
  printWindow.document.close();
  printWindow.focus();
  return true;
}

export interface ClientReportPayload {
  agencyName: string;
  client: Client;
  rights: Array<{
    right: UsageRight;
    status: PermissionStatus;
    assetTitle: string;
    creatorName: string;
  }>;
  campaigns: Array<{
    campaign: Campaign;
    isCleared: boolean;
    clearedCount: number;
    totalAssets: number;
  }>;
}

export function openPrintableClientReport(payload: ClientReportPayload): boolean {
  const { agencyName, client, rights, campaigns } = payload;
  const generatedAt = new Date().toLocaleString();
  const rightsRows = rights.length
    ? rights
        .map(
          ({ right, status, assetTitle, creatorName }) => `<tr>
            <td><strong>${escapeHtml(assetTitle)}</strong><br><span class="muted">${escapeHtml(creatorName)}</span></td>
            <td>${escapeHtml(right.permissionType)}</td>
            <td>${escapeHtml(right.allowedPlatforms.join(', '))}</td>
            <td style="text-transform:capitalize">${escapeHtml(right.usageTypes.join(', '))}</td>
            <td>${escapeHtml(right.territory)}</td>
            <td>${escapeHtml(formatDisplayDate(right.startDate))} – ${escapeHtml(formatDisplayDate(right.expirationDate))}</td>
            <td><strong>${escapeHtml(status)}</strong></td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="7">No usage-rights records recorded for this client.</td></tr>';

  const campaignRows = campaigns.length
    ? campaigns
        .map(
          ({ campaign, isCleared, clearedCount, totalAssets }) => `<tr>
            <td><strong>${escapeHtml(campaign.name)}</strong></td>
            <td>${escapeHtml(formatDisplayDate(campaign.startDate))} – ${escapeHtml(formatDisplayDate(campaign.endDate))}</td>
            <td>${escapeHtml(campaign.intendedPlatforms.join(', '))}</td>
            <td>${clearedCount}/${totalAssets} cleared</td>
            <td><strong>${isCleared ? 'Cleared' : 'Action Required'}</strong></td>
          </tr>`
        )
        .join('')
    : '<tr><td colspan="5">No campaigns logged for this client.</td></tr>';

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Client Rights Summary - ${escapeHtml(client.brandName)}</title>
<style>
  body{font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f1d3a;margin:36px auto;max-width:1040px;padding:0 24px}
  .agency{font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:#1d4ed8;margin:0 0 4px}
  h1{font-size:24px;margin:0 0 4px}h2{font-size:16px;margin:26px 0 10px}
  .meta{color:#475569;margin:0 0 22px;font-size:13px}.muted{color:#64748b;font-size:12px}
  table{width:100%;border-collapse:collapse;font-size:12px}th,td{text-align:left;padding:9px 10px;border:1px solid #e2e8f0;vertical-align:top}
  th{background:#f2f6ff;color:#334155}
  .print{margin:0 0 20px;padding:9px 14px;border:0;border-radius:6px;background:#1d4ed8;color:#fff;font-weight:600;cursor:pointer}
  @media print{.print{display:none}body{margin:0;max-width:none;padding:0}}
</style>
</head>
<body>
<button class="print" onclick="window.print()">Print / Save as PDF</button>
<p class="agency">${escapeHtml(agencyName)} · Client Licensing Ledger</p>
<h1>${escapeHtml(client.brandName)} — Rights &amp; Clearance Summary</h1>
<p class="meta">${escapeHtml(client.industry)} · ${escapeHtml(client.primaryMarket)} · Generated ${escapeHtml(generatedAt)}</p>
<h2>Licensed Content &amp; Usage Rights (${rights.length})</h2>
<table>
  <thead><tr><th>Asset / Creator</th><th>Permission</th><th>Platforms</th><th>Usage</th><th>Territory</th><th>Term</th><th>Status</th></tr></thead>
  <tbody>${rightsRows}</tbody>
</table>
<h2>Client Campaigns (${campaigns.length})</h2>
<table>
  <thead><tr><th>Campaign</th><th>Dates</th><th>Platforms</th><th>Assets Cleared</th><th>Clearance</th></tr></thead>
  <tbody>${campaignRows}</tbody>
</table>
</body>
</html>`;

  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  win.focus();
  return true;
}
