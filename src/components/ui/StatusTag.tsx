import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Lock,
  MinusCircle,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { CampaignStatus, PermissionStatus } from '../../types/domain';

type AnyStatus =
  | PermissionStatus
  | CampaignStatus
  | 'No Rights Recorded'
  | 'Missing'
  | 'Cleared'
  | 'Action Required';

interface StatusTagProps {
  status: AnyStatus;
  compact?: boolean;
}

const STATUS_CONFIG: Record<
  AnyStatus,
  {
    bg: string;
    border: string;
    text: string;
    icon: React.FC<{ className?: string }>;
  }
> = {
  Active: { bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-800', icon: CheckCircle2 },
  Cleared: { bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-800', icon: ShieldCheck },
  'Expiring Soon': { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-800', icon: AlertTriangle },
  Expired: { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-800', icon: XCircle },
  'Action Required': { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-800', icon: ShieldAlert },
  'Pending Approval': { bg: 'bg-indigo-50', border: 'border-indigo-200', text: 'text-indigo-800', icon: Clock },
  Upcoming: { bg: 'bg-sky-50', border: 'border-sky-200', text: 'text-sky-800', icon: Clock },
  Restricted: { bg: 'bg-orange-50', border: 'border-orange-200', text: 'text-orange-800', icon: Lock },
  Incomplete: { bg: 'bg-slate-100', border: 'border-slate-200', text: 'text-slate-700', icon: AlertTriangle },
  'No Rights Recorded': { bg: 'bg-slate-100', border: 'border-slate-200', text: 'text-slate-700', icon: MinusCircle },
  Missing: { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-800', icon: XCircle },
  Live: { bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-800', icon: CheckCircle2 },
  Scheduled: { bg: 'bg-indigo-50', border: 'border-indigo-200', text: 'text-indigo-800', icon: Clock },
  Draft: { bg: 'bg-slate-100', border: 'border-slate-200', text: 'text-slate-700', icon: MinusCircle },
  Paused: { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-800', icon: AlertTriangle },
  Completed: { bg: 'bg-slate-100', border: 'border-slate-200', text: 'text-slate-600', icon: CheckCircle2 },
  Planning: { bg: 'bg-sky-50', border: 'border-sky-200', text: 'text-sky-800', icon: Clock },
  'Awaiting Approval': { bg: 'bg-amber-50', border: 'border-amber-200', text: 'text-amber-800', icon: Clock },
  'Ready to Launch': { bg: 'bg-emerald-50', border: 'border-emerald-200', text: 'text-emerald-800', icon: ShieldCheck },
  Cancelled: { bg: 'bg-red-50', border: 'border-red-200', text: 'text-red-700', icon: XCircle },
  Archived: { bg: 'bg-slate-100', border: 'border-slate-200', text: 'text-slate-500', icon: Lock },
};

export const StatusTag: React.FC<StatusTagProps> = ({ status, compact = false }) => {
  const cfg = STATUS_CONFIG[status] ?? STATUS_CONFIG.Draft;
  const Icon = cfg.icon;

  return (
    <span
      className={`crm-status-tag inline-flex items-center gap-1.5 rounded-full border ${cfg.bg} ${cfg.border} ${cfg.text} ${
        compact ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-1 text-[11px]'
      } font-semibold whitespace-nowrap shrink-0`}
    >
      <Icon className={compact ? 'h-3 w-3 shrink-0' : 'h-3.5 w-3.5 shrink-0'} />
      <span>{status}</span>
    </span>
  );
};
