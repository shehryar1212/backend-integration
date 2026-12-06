import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  FileText,
  FolderOpen,
  Layers,
  Menu,
  ShieldCheck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { supabase } from '../../lib/supabaseClient';
import { DashboardPage } from '../../types/domain';
import {
  computeEffectiveStatus,
  daysUntil,
  evaluateCampaignClearance,
  formatDisplayDate,
  REFERENCE_TODAY,
} from '../../utils/rightsEngine';
import { Modal } from '../ui/Modal';
import { StatusTag } from '../ui/StatusTag';

interface MarketingPageProps {
  onEnterDashboard: (page?: DashboardPage) => void;
  onOpenAuth: (mode: 'signup' | 'signin') => void;
}

type InfoModalType = 'signin' | 'resources' | 'privacy' | 'terms' | 'contact' | 'pricing' | null;

export const MarketingPage: React.FC<MarketingPageProps> = ({
  onEnterDashboard,
  onOpenAuth,
}) => {
    const { state } = useWorkspace();

  useEffect(() => {
    const hash = window.location.hash;

    if (hash === '#pricing') {
      document.getElementById('pricing')?.scrollIntoView({ behavior: 'smooth' });
    } else if (hash === '#resources') {
      setInfoModal('resources');
    } else if (hash === '#signin') {
      onOpenAuth('signin');
    } else if (hash === '#signup') {
      onOpenAuth('signup');
    }
  }, []);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [infoModal, setInfoModal] = useState<InfoModalType>(null);
  const [selectedPlan, setSelectedPlan] = useState<string>('Growth');
  const [contactForm, setContactForm] = useState({ name: '', email: '', agency: '', companyType: '', creatorVolume: '', message: '' });
  const [contactSubmitted, setContactSubmitted] = useState(false);
  const [contactSubmitting, setContactSubmitting] = useState(false);
  const [contactError, setContactError] = useState('');

  const previewStats = useMemo(() => {
    const windowDays = state.settings.expiringSoonWindowDays;
    let active = 0;
    let expiring = 0;
    let expired = 0;

    const expiringRows = state.usageRights
      .map((right) => {
        const status = computeEffectiveStatus(right, windowDays, REFERENCE_TODAY);
        if (status === 'Active') active += 1;
        else if (status === 'Expiring Soon') expiring += 1;
        else if (status === 'Expired') expired += 1;

        const asset = state.contentAssets.find((a) => a.id === right.contentAssetId);
        const creator = state.creators.find((c) => c.id === right.creatorId);
        const client = state.clients.find((c) => c.id === right.clientId);
        return {
          id: right.id,
          assetTitle: asset?.title ?? 'Asset',
          creatorName: creator?.fullName ?? 'Creator',
          clientName: client?.brandName ?? 'Client',
          expirationDate: right.expirationDate,
          daysLeft: daysUntil(right.expirationDate, REFERENCE_TODAY),
          status,
        };
      })
      .filter((r) => r.status === 'Expiring Soon' || r.status === 'Expired')
      .sort((a, b) => a.daysLeft - b.daysLeft)
      .slice(0, 3);

    const clearancePreview = state.campaigns.slice(0, 2).map((camp) => {
      const report = evaluateCampaignClearance(
        camp,
        state.contentAssets,
        state.creators,
        state.usageRights,
        windowDays,
        REFERENCE_TODAY
      );
      return {
        id: camp.id,
        name: camp.name,
        isCleared: report.isCleared,
        summary: `${report.clearedCount}/${report.totalAssets} assets cleared`,
      };
    });

    return {
      totalAssets: state.contentAssets.length,
      active,
      expiring,
      expired,
      expiringRows,
      clearancePreview,
    };
  }, [state]);

  const scrollToSection = (id: string) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = contactForm.name.trim();
    const email = contactForm.email.trim();
    const agency = contactForm.agency.trim();
    const companyType = contactForm.companyType.trim();
    const creatorVolume = contactForm.creatorVolume.trim();
    const message = [
      contactForm.message.trim(),
      companyType ? `Company type: ${companyType}` : '',
      creatorVolume ? `Creators managed: ${creatorVolume}` : '',
    ].filter(Boolean).join('\n\n');

    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setContactError('Please enter your name and a valid work email address.');
      return;
    }

    setContactError('');
    setContactSubmitting(true);

    try {
      const { error } = await supabase.from('contact_inquiries').insert({
        name,
        email,
        agency: agency || null,
        message: message || null,
      });

      if (error) throw error;

      setContactSubmitted(true);
    } catch (error) {
      console.error('Contact inquiry submission failed:', error);
      setContactError(
        'We could not save your inquiry. Please try again in a moment.'
      );
    } finally {
      setContactSubmitting(false);
    }
  };

  return (
    <div className="crm-marketing min-h-screen bg-white text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="crm-marketing-header sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Creator Rights Manager
          </a>

          {/* Zone 2: Clean single-line text links */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
            <button
              type="button"
              onClick={() => scrollToSection('product')}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Product
            </button>
            <a
              href="/features"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Features
            </a>
            <a
              href="/creator-usage-rights-management"
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Rights Guide
            </a>
            <button
              type="button"
              onClick={() => scrollToSection('pricing')}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('resources')}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Resources
            </button>
            <button
              type="button"
              onClick={() => onOpenAuth('signin')}
              className="hover:text-slate-900 hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Sign in
            </button>
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="hidden sm:inline-flex items-center justify-center rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white transition-all duration-200 ease-out hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-lg active:translate-y-0 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap shrink-0"
            >
              Start free
            </button>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="inline-flex md:hidden items-center justify-center rounded-md border border-slate-200 p-2 text-slate-700 hover:bg-slate-50"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Nav Drawer */}
        {mobileMenuOpen && (
          <div className="border-t border-slate-200 bg-white px-6 py-4 md:hidden">
            <div className="flex flex-col gap-3 text-sm font-medium text-slate-700">
              <button
                type="button"
                onClick={() => scrollToSection('product')}
                className="text-left py-1.5 hover:text-slate-900"
              >
                Product
              </button>
              <a
              href="/features"
              className="text-left py-1.5 hover:text-slate-900"
            >
              Features
            </a>
              <a
                href="/creator-usage-rights-management"
                className="text-left py-1.5 hover:text-slate-900"
              >
                Rights Guide
              </a>
              <button
                type="button"
                onClick={() => scrollToSection('pricing')}
                className="text-left py-1.5 hover:text-slate-900"
              >
                Pricing
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setInfoModal('resources');
                }}
                className="text-left py-1.5 hover:text-slate-900"
              >
                Resources
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuth('signin');
                }}
                className="text-left py-1.5 hover:text-slate-900"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAuth('signup');
                }}
                className="mt-2 inline-flex items-center justify-center rounded-md bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white transition-all duration-200 ease-out hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-lg active:translate-y-0 active:scale-[0.98]"
              >
                Start free
              </button>
            </div>
          </div>
        )}
      </header>

      <main id="top">
        {/* Hero Section */}
        <section id="product" className="crm-hero border-b border-slate-200 bg-slate-50/60">
          <div className="mx-auto flex w-full max-w-7xl flex-col items-center px-6 pb-16 pt-16 text-center lg:pb-24 lg:pt-24">
            <div className="crm-hero-copy mx-auto w-full max-w-4xl">
              <h1 className="mt-5 font-display text-[clamp(2.65rem,6vw,5.25rem)] font-bold leading-[1.02] tracking-[-0.045em] [word-spacing:0.08em] text-slate-950 [text-wrap:balance]">
                Know what your team is cleared to publish.
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
                Stop chasing creator permissions across spreadsheets and inboxes. We manage which content your team can use, what each license allows, and which rights need attention before a campaign goes live.
              </p>
              <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => onOpenAuth('signup')}
                  className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-6 py-3 text-sm font-semibold text-white shadow-sm transition-all duration-200 ease-out hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-lg active:translate-y-0 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
                >
                  <span>Start free</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
              <p className="mt-4 text-xs text-slate-500">
                For UGC agencies, influencer marketing teams, and brands managing creator content.
              </p>
            </div>

            {/* Full-width product preview beneath the centered hero copy */}
            <div className="mx-auto mt-14 max-w-6xl text-left sm:mt-16">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-1">
                <div>
                  <p className="text-sm font-semibold text-white">A clear view of your creator rights</p>
                </div>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600">
                  <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                  Rights records and campaign checks
                </span>
              </div>
              <div className="crm-product-preview overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-[0_28px_90px_-36px_rgba(15,23,42,0.38)]">
                <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 sm:px-6">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
                      <ShieldCheck className="h-4 w-4" />
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-900">Northbridge Social</p>
                      <p className="text-[10px] text-slate-500">Agency workspace</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="hidden text-[11px] text-slate-500 sm:inline">Workspace overview</span>
                    <button type="button" onClick={() => onEnterDashboard('overview')} className="rounded-md bg-indigo-600 px-3 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-indigo-700">
                      Open workspace <ArrowRight className="ml-1 inline h-3 w-3" />
                    </button>
                  </div>
                </div>

                <div className="grid min-h-[570px] grid-cols-1 bg-slate-50/70 md:grid-cols-[176px_minmax(0,1fr)]">
                  <aside className="hidden border-r border-slate-200 bg-white p-3 md:block">
                    <p className="px-2 pb-2 pt-1 text-[9px] font-semibold uppercase tracking-[0.14em] text-slate-400">Workspace</p>
                    <div className="space-y-1 text-[11px]">
                      <div className="flex items-center gap-2 rounded-md bg-indigo-50 px-2.5 py-2 font-semibold text-indigo-700"><Layers className="h-3.5 w-3.5" /> Overview</div>
                      <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><Users className="h-3.5 w-3.5" /> Creators & clients</div>
                      <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><FolderOpen className="h-3.5 w-3.5" /> Content library</div>
                      <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><ShieldCheck className="h-3.5 w-3.5" /> Usage rights</div>
                      <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><CalendarClock className="h-3.5 w-3.5" /> Expiring soon</div>
                      <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><CheckCircle2 className="h-3.5 w-3.5" /> Campaigns</div>
                      <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><FileText className="h-3.5 w-3.5" /> Documents</div>
                    </div>
                    <div className="mt-6 border-t border-slate-100 pt-4">
                      <p className="px-2 pb-2 text-[9px] font-semibold uppercase tracking-[0.14em] text-slate-400">Operations</p>
                      <div className="space-y-1 text-[11px]">
                        <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><ShieldCheck className="h-3.5 w-3.5" /> Spark Ads codes</div>
                        <div className="flex items-center gap-2 px-2.5 py-2 text-slate-500"><Users className="h-3.5 w-3.5" /> Team members</div>
                      </div>
                    </div>
                    <div className="mt-8 rounded-lg bg-slate-50 p-2.5">
                      <div className="flex items-center gap-2">
                        <div className="flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-[9px] font-bold text-indigo-700">CS</div>
                        <div><p className="text-[10px] font-semibold text-slate-800">Claire Sutton</p><p className="text-[9px] text-slate-500">Workspace owner</p></div>
                      </div>
                    </div>
                  </aside>

                  <div className="min-w-0 p-3 sm:p-5">
                    <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
                      <div><p className="text-[10px] font-medium text-slate-500">MONDAY, DECEMBER 7</p><h3 className="mt-1 text-base font-semibold tracking-tight text-slate-900 sm:text-lg">Rights at a glance</h3><p className="mt-1 text-[11px] text-slate-500">Your creator content, permissions and campaign readiness.</p></div>
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[10px] font-medium text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Workspace up to date</span>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
                      <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="flex items-center justify-between"><p className="text-[10px] text-slate-500">Content assets</p><FolderOpen className="h-3.5 w-3.5 text-slate-400" /></div><p className="mt-2 text-xl font-semibold tracking-tight text-slate-900">{previewStats.totalAssets}</p><p className="mt-1 text-[9px] text-slate-500">In your library</p></div>
                      <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="flex items-center justify-between"><p className="text-[10px] text-slate-500">Active rights</p><ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /></div><p className="mt-2 text-xl font-semibold tracking-tight text-emerald-700">{previewStats.active}</p><p className="mt-1 text-[9px] text-slate-500">Currently in term</p></div>
                      <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="flex items-center justify-between"><p className="text-[10px] text-slate-500">Expiring soon</p><CalendarClock className="h-3.5 w-3.5 text-amber-600" /></div><p className="mt-2 text-xl font-semibold tracking-tight text-amber-700">{previewStats.expiring}</p><p className="mt-1 text-[9px] text-slate-500">Renewal attention</p></div>
                      <div className="rounded-lg border border-slate-200 bg-white p-3"><div className="flex items-center justify-between"><p className="text-[10px] text-slate-500">Expired rights</p><AlertTriangle className="h-3.5 w-3.5 text-rose-600" /></div><p className="mt-2 text-xl font-semibold tracking-tight text-rose-700">{previewStats.expired}</p><p className="mt-1 text-[9px] text-slate-500">Review before use</p></div>
                    </div>

                    <div className="mt-3.5 grid grid-cols-1 gap-3 xl:grid-cols-[1.35fr_0.9fr]">
                      <section className="min-w-0 rounded-lg border border-slate-200 bg-white p-3">
                        <div className="mb-3 flex items-center justify-between gap-2"><div><h4 className="text-[11px] font-semibold text-slate-900">Rights needing attention</h4><p className="mt-0.5 text-[9px] text-slate-500">Upcoming expirations and lapsed permissions</p></div><span className="rounded-full bg-amber-50 px-2 py-1 text-[9px] font-medium text-amber-700">{previewStats.expiring + previewStats.expired} to review</span></div>
                        <div className="space-y-2">
                          {previewStats.expiringRows.length > 0 ? previewStats.expiringRows.map((row) => <div key={row.id} className="flex items-center justify-between gap-2 rounded-md bg-slate-50 px-2.5 py-2"><div className="min-w-0"><p className="truncate text-[10px] font-medium text-slate-800">{row.assetTitle}</p><p className="truncate text-[9px] text-slate-500">{row.creatorName} · {row.clientName}</p></div><div className="shrink-0 text-right"><p className="text-[9px] text-slate-600">{formatDisplayDate(row.expirationDate)}</p><StatusTag status={row.status} compact /></div></div>) : <div className="rounded-md bg-slate-50 px-3 py-4 text-center"><CheckCircle2 className="mx-auto h-4 w-4 text-emerald-600" /><p className="mt-1 text-[10px] font-medium text-slate-700">No sample rights need attention</p><p className="mt-0.5 text-[9px] text-slate-500">Expiring and expired records appear here.</p></div>}
                        </div>
                        <button type="button" onClick={() => onEnterDashboard('expiring')} className="mt-3 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700">View expiry tracker <ArrowRight className="ml-1 inline h-3 w-3" /></button>
                      </section>

                      <section className="rounded-lg border border-slate-200 bg-white p-3">
                        <div className="mb-3 flex items-center justify-between"><div><h4 className="text-[11px] font-semibold text-slate-900">Campaign clearance</h4><p className="mt-0.5 text-[9px] text-slate-500">Check rights against campaign plans</p></div><CheckCircle2 className="h-4 w-4 text-indigo-600" /></div>
                        <div className="space-y-2">
                          {previewStats.clearancePreview.length > 0 ? previewStats.clearancePreview.map((item) => <button key={item.id} type="button" onClick={() => onEnterDashboard('campaigns')} className="flex w-full items-center justify-between gap-2 rounded-md border border-slate-100 px-2.5 py-2 text-left hover:bg-slate-50"><div className="min-w-0"><p className="truncate text-[10px] font-medium text-slate-800">{item.name}</p><p className="mt-0.5 text-[9px] text-slate-500">{item.summary}</p></div><StatusTag status={item.isCleared ? 'Cleared' : 'Action Required'} compact /></button>) : <div className="rounded-md bg-slate-50 p-3 text-[10px] text-slate-500">Campaign checks show whether selected assets match recorded usage, platform, territory and dates.</div>}
                        </div>
                        <button type="button" onClick={() => onEnterDashboard('campaigns')} className="mt-3 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700">Review campaigns <ArrowRight className="ml-1 inline h-3 w-3" /></button>
                      </section>
                    </div>

                    <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-3">
                      <section className="rounded-lg border border-slate-200 bg-white p-3">
                        <div className="flex items-center gap-2"><div className="rounded-md bg-slate-100 p-1.5"><ShieldCheck className="h-3.5 w-3.5 text-slate-600" /></div><h4 className="text-[10px] font-semibold text-slate-900">Spark Ads authorizations</h4></div>
                        <div className="mt-3 flex items-center justify-between"><div><p className="text-base font-semibold text-slate-900">TikTok</p><p className="text-[9px] text-slate-500">Code & authorization dates</p></div><span className="rounded-full bg-emerald-50 px-2 py-1 text-[9px] font-medium text-emerald-700">Tracked</span></div>
                        <button type="button" onClick={() => onEnterDashboard('spark-codes')} className="mt-3 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700">Manage Spark Codes <ArrowRight className="ml-1 inline h-3 w-3" /></button>
                      </section>
                      <section className="rounded-lg border border-slate-200 bg-white p-3">
                        <div className="flex items-center gap-2"><div className="rounded-md bg-slate-100 p-1.5"><FileText className="h-3.5 w-3.5 text-slate-600" /></div><h4 className="text-[10px] font-semibold text-slate-900">Permission evidence</h4></div>
                        <p className="mt-3 text-[10px] leading-relaxed text-slate-600">Keep creator agreements, usage addendums and approval records alongside the rights they support.</p>
                        <button type="button" onClick={() => onEnterDashboard('documents')} className="mt-2 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700">Open documents <ArrowRight className="ml-1 inline h-3 w-3" /></button>
                      </section>
                      <section className="rounded-lg border border-slate-200 bg-white p-3">
                        <div className="flex items-center gap-2"><div className="rounded-md bg-slate-100 p-1.5"><Users className="h-3.5 w-3.5 text-slate-600" /></div><h4 className="text-[10px] font-semibold text-slate-900">Team access</h4></div>
                        <div className="mt-3 flex items-center -space-x-1.5"><span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-indigo-100 text-[8px] font-semibold text-indigo-700">CS</span><span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-emerald-100 text-[8px] font-semibold text-emerald-700">JT</span><span className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-amber-100 text-[8px] font-semibold text-amber-700">AM</span></div>
                        <p className="mt-2 text-[9px] text-slate-500">Role-based workspace access</p>
                        <button type="button" onClick={() => onEnterDashboard('settings')} className="mt-2 text-[10px] font-semibold text-indigo-600 hover:text-indigo-700">Manage team <ArrowRight className="ml-1 inline h-3 w-3" /></button>
                      </section>
                    </div>
                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/60 px-3 py-2.5">
                      <div className="flex items-center gap-2"><CheckCircle2 className="h-3.5 w-3.5 text-indigo-600" /><p className="text-[10px] font-medium text-slate-700">Creator approval links keep permission requests connected to the workspace.</p></div>
                      <span className="text-[9px] font-medium text-indigo-700">Approval workflow</span>
                    </div>
                  </div>
                </div>
              </div>
              <p className="mt-3 text-center text-[11px] leading-relaxed text-slate-500">
                Preview data is illustrative. Actual rights and clearance decisions depend on the records entered and maintained by your team.
              </p>
            </div>
          </div>
        </section>

        {/* Problem Section */}
        <section className="crm-story-section border-b border-slate-200 bg-white py-20">
          <div className="mx-auto max-w-7xl px-6">
            <div className="grid grid-cols-1 gap-12 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl [text-wrap:balance]">
                  Creator permissions shouldn&apos;t live in scattered spreadsheets.
                </h2>
                <p className="mt-4 text-sm leading-relaxed text-slate-600">
                  When agencies run paid social, organic reposts, and whitelisting across multiple
                  brands, manual tracking breaks down fast. One overlooked expiry date or missing
                  paid-media clause exposes both agency and client.
                </p>
              </div>

              <div className="lg:col-span-7">
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-slate-50/40">
                  {[
                    {
                      title: 'Contracts stored across multiple folders',
                      detail:
                        'SOWs, talent releases, and email addendums end up split across Drive folders, Slack threads, and account manager inboxes.',
                    },
                    {
                      title: 'Usage rights tracked manually',
                      detail:
                        'Spreadsheet columns go stale as soon as a campaign changes territory, platform scope, or media spend.',
                    },
                    {
                      title: 'Unclear permission expiration dates',
                      detail:
                        'Media buyers keep running paid ads after a 90-day or 6-month usage window has quietly lapsed.',
                    },
                    {
                      title: 'Difficulty confirming paid advertising approval',
                      detail:
                        'Organic repost permissions get mistaken for paid Meta, TikTok, or YouTube whitelisting approval.',
                    },
                    {
                      title: 'No central record of content licensing across clients',
                      detail:
                        'Account leads waste hours auditing past campaigns before renewing or repurposing top-performing UGC.',
                    },
                  ].map((item, idx) => (
                    <div key={item.title} className="flex items-start gap-4 px-5 py-4">
                      <span className="mt-0.5 font-mono text-xs font-medium text-slate-400 tabular-nums">
                        0{idx + 1}.
                      </span>
                      <div>
                        <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600">{item.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Features Section */}
        <section id="features" className="crm-feature-section border-b border-slate-200 bg-slate-50/50 py-20">
          <div className="mx-auto max-w-7xl px-6">
            <div className="max-w-2xl">
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl [text-wrap:balance]">
                Every asset, contract, and campaign check in one system.
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-slate-600">
                Structured around how influencer and UGC teams actually license, organize, and
                clear creator content before launch.
              </p>
            </div>

            <div className="mt-12 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
              {[
                {
                  icon: Users,
                  title: 'Creator Management',
                  description:
                    'Store creator profiles, contact details, social accounts and collaboration history across every brand client.',
                  target: 'creators' as DashboardPage,
                },
                {
                  icon: FolderOpen,
                  title: 'Content Library',
                  description:
                    'Organize creator videos, images, post URLs and content associated with each client in a searchable catalog.',
                  target: 'content' as DashboardPage,
                },
                {
                  icon: ShieldCheck,
                  title: 'Usage Rights Tracking',
                  description:
                    'Record allowed platforms, usage type, geographic territory, start date, end date and licensing conditions.',
                  target: 'rights' as DashboardPage,
                },
                {
                  icon: FileText,
                  title: 'Contract & Evidence Storage',
                  description:
                    'Attach contracts, agreements, screenshots and permission documentation directly to each content record.',
                  target: 'documents' as DashboardPage,
                },
                {
                  icon: CalendarClock,
                  title: 'Expiry Monitoring',
                  description:
                    'Identify permissions approaching expiration and show expired rights clearly before ads stay live past term.',
                  target: 'expiring' as DashboardPage,
                },
                {
                  icon: Layers,
                  title: 'Campaign Clearance',
                  description:
                    'Check whether content has valid permissions for platform, usage type, territory, and dates before launch.',
                  target: 'campaigns' as DashboardPage,
                },
              ].map((feature) => {
                const Icon = feature.icon;
                return (
                  <div
                    key={feature.title}
                    className="crm-feature-card flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-6"
                  >
                    <div>
                      <div className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-indigo-600">
                        <Icon className="h-4 w-4" />
                      </div>
                      <h3 className="mt-4 text-base font-semibold text-slate-900">
                        {feature.title}
                      </h3>
                      <p className="mt-2 text-sm leading-relaxed text-slate-600">
                        {feature.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => onEnterDashboard(feature.target)}
                      className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700 w-fit"
                    >
                      <span>View in dashboard</span>
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="mt-8">
              <a
                href="/features"
                className="inline-flex items-center gap-1.5 text-sm font-semibold text-indigo-600 hover:text-indigo-700"
              >
                Explore all creator rights management features
                <ArrowRight className="h-4 w-4" />
              </a>
            </div>
          </div>
        </section>

        {/* How It Works */}
        <section className="crm-workflow-section border-b border-slate-200 bg-white py-20">
          <div className="mx-auto max-w-7xl px-6">
            <div className="max-w-xl">
              <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                How agencies clear content in four steps
              </h2>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  step: '01.',
                  title: 'Add your brand clients and creators',
                  detail:
                    'Set up each brand workspace with creator contact details, social handles, and market region.',
                },
                {
                  step: '02.',
                  title: 'Upload or register creator content',
                  detail:
                    'Log reels, TikToks, Shorts, and editorial stills with post URLs tied to their creator and client.',
                },
                {
                  step: '03.',
                  title: 'Record usage permissions and supporting documents',
                  detail:
                    'Define allowed platforms, paid vs. organic scope, territory, dates, and contract evidence.',
                },
                {
                  step: '04.',
                  title: 'Monitor expiry dates and campaign clearance',
                  detail:
                    'Spot upcoming renewals and verify every selected asset before launching paid campaigns.',
                },
              ].map((item) => (
                <div
                  key={item.step}
                  className="rounded-lg border border-slate-200 bg-slate-50/40 p-5"
                >
                  <span className="font-mono text-xs font-semibold text-indigo-600 tabular-nums">
                    {item.step}
                  </span>
                  <h3 className="mt-2.5 text-sm font-semibold text-slate-900">{item.title}</h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">{item.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Rights and legal clarity */}
        <section className="border-b border-slate-200 bg-slate-50/60 py-16">
          <div className="mx-auto grid max-w-7xl gap-5 px-6 md:grid-cols-[0.8fr_1.2fr] md:items-start">
            <div>
              <p className="text-xs font-medium text-indigo-700">Clear records. Clear responsibility.</p>
              <h2 className="mt-2 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                Your team stays in control of rights decisions.
              </h2>
            </div>
            <div className="space-y-3 text-sm leading-relaxed text-slate-600">
              <p>Creator Rights Manager records the permissions, licensing terms, evidence, and authorization details your team enters. It does not independently verify agreements, obtain permissions, grant usage rights, or provide legal approval.</p>
              <p>Campaign checks reflect the information recorded in your workspace. Your agency remains responsible for confirming the underlying agreements and obtaining appropriate legal advice before use.</p>
            </div>
          </div>
        </section>

        {/* Pricing Section */}
        <section id="pricing" className="crm-pricing-section border-b border-slate-200 bg-slate-50/60 py-20">
          <div className="mx-auto max-w-7xl px-6">
            <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
              <div>
                <p className="text-xs font-medium text-indigo-700">
                  Planned introductory pricing · Online subscriptions are not available yet
                </p>
                <h2 className="mt-1.5 font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
                  Transparent plans as your agency scales
                </h2>
              </div>
              <p className="text-xs text-slate-500 max-w-sm">
                All introductory plans include per-asset rights records, expiry monitoring, and
                campaign clearance checks.
              </p>
            </div>

            <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-3">
              {[
                {
                  name: 'Starter',
                  audience: 'For boutique UGC & social teams',
                  price: '$19',
                  cadence: '/month',
                  limits: [
                    'Up to 3 brand clients',
                    'Up to 25 creator profiles',
                    '150 tracked content assets',
                    '30-day & 7-day expiry alerts',
                    '1 agency workspace',
                  ],
                  highlighted: false,
                },
                {
                  name: 'Growth',
                  audience: 'For scaling influencer agencies',
                  price: '$49',
                  cadence: '/month',
                  limits: [
                    'Up to 15 brand clients',
                    'Up to 150 creator profiles',
                    '1,000 tracked content assets',
                    'Full campaign clearance checklist',
                    '5 team seats included',
                  ],
                  highlighted: true,
                },
                {
                  name: 'Agency',
                  audience: 'For multi-brand agency operations',
                  price: '$99',
                  cadence: '/month',
                  limits: [
                    'Unlimited brand clients',
                    'Unlimited creator profiles',
                    'Unlimited content & document records',
                    'Dedicated private client workspaces',
                    'Unlimited team seats & audit log',
                  ],
                  highlighted: false,
                },
              ].map((plan) => (
                <div
                  key={plan.name}
                  className={`flex flex-col justify-between rounded-lg border bg-white p-6 ${
                    plan.highlighted
                      ? 'border-indigo-600 ring-1 ring-indigo-600'
                      : 'border-slate-200'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <h3 className="text-base font-semibold text-slate-900">{plan.name}</h3>
                      <span className="text-[11px] font-medium text-indigo-700">
                        Introductory
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-500">{plan.audience}</p>
                    <div className="mt-5 flex items-baseline gap-1 border-b border-slate-200 pb-5">
                      <span className="font-mono text-3xl font-bold text-slate-900 tabular-nums">
                        {plan.price}
                      </span>
                      <span className="text-xs text-slate-500">{plan.cadence}</span>
                    </div>
                    <ul className="mt-5 space-y-2.5 text-xs text-slate-700">
                      {plan.limits.map((line) => (
                        <li key={line} className="flex items-start gap-2">
                          <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-indigo-600" />
                          <span>{line}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setSelectedPlan(plan.name);
                      setInfoModal('pricing');
                    }}
                    className={`mt-7 w-full rounded-md px-4 py-2.5 text-xs font-semibold transition-colors ${
                      plan.highlighted
                        ? 'bg-indigo-600 text-white hover:bg-indigo-700'
                        : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    Select {plan.name}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Final CTA */}
        <section className="crm-final-section border-b border-slate-200 bg-white py-20">
          <div className="mx-auto max-w-4xl px-6 text-center">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl [text-wrap:balance]">
              Bring your creator content rights into one organized workspace.
            </h2>
            <p className="mt-3 text-sm text-slate-600">
              Create an account to organize your creator rights records, or request a walkthrough of the workflow.
            </p>
            <div className="mt-7 flex justify-center">
              <button
                type="button"
                onClick={() => onOpenAuth('signup')}
                className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-6 py-3 text-sm font-semibold text-white transition-all duration-200 ease-out hover:-translate-y-0.5 hover:bg-indigo-700 hover:shadow-lg active:translate-y-0 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 whitespace-nowrap"
              >
                <span>Start free</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="bg-slate-50 py-10">
        <div className="mx-auto flex max-w-7xl flex-col items-start justify-between gap-6 px-6 sm:flex-row sm:items-center">
          <div>
            <span className="font-display text-sm font-bold text-slate-900">
              Creator Rights Manager
            </span>
            <p className="mt-1 text-xs text-slate-500">
              Content licensing &amp; usage-rights workspace for agencies in the US, UK &amp; Australia.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600">
            <button
              type="button"
              onClick={() => scrollToSection('product')}
              className="hover:text-slate-900"
            >
              Product
            </button>
            <a
              href="/features"
              className="hover:text-slate-900"
            >
              Features
            </a>
            <a
              href="/creator-usage-rights-management"
              className="hover:text-slate-900"
            >
              Rights Guide
            </a>
            <button
              type="button"
              onClick={() => scrollToSection('pricing')}
              className="hover:text-slate-900"
            >
              Pricing
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('privacy')}
              className="hover:text-slate-900"
            >
              Privacy
            </button>
            <button
              type="button"
              onClick={() => setInfoModal('terms')}
              className="hover:text-slate-900"
            >
              Terms
            </button>
            <button
              type="button"
              onClick={() => {
                setContactSubmitted(false);
                setContactError('');
                setInfoModal('contact');
              }}
              className="hover:text-slate-900"
            >
              Contact
            </button>
          </div>
        </div>
      </footer>

      {/* Contextual Modals for Sign In / Pricing / Resources / Legal / Contact */}
      <Modal
        isOpen={infoModal === 'signin'}
        onClose={() => setInfoModal(null)}
        title="Sign in to Workspace"
        subtitle="Supabase-powered account access"
      >
        <div className="space-y-4">
          <div className="rounded-md border border-indigo-200 bg-indigo-50/70 p-3.5 text-xs leading-relaxed text-indigo-900">
            This preview opens a sample workspace for{' '}
            <strong>Northbridge Social</strong>. Your own agency workspace uses Supabase authentication and stored workspace data. This sample workspace is provided for evaluation.
            
          </div>
          <div className="space-y-2 text-xs text-slate-600">
            <p>
              Workspace Owner: <span className="font-medium text-slate-900">Claire Sutton</span>
            </p>
            <p>
              Markets Covered:{' '}
              <span className="font-medium text-slate-900">United States, United Kingdom, Australia</span>
            </p>
          </div>
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setInfoModal(null)}
              className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => {
                setInfoModal(null);
                onEnterDashboard('overview');
              }}
              className="rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Open Sample Workspace
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={infoModal === 'pricing'}
        onClose={() => setInfoModal(null)}
        title={`${selectedPlan} Plan — Introductory Pricing`}
        subtitle="Subscription checkout is not available yet"
      >
        <div className="space-y-4 text-xs leading-relaxed text-slate-600">
          <p>
            You selected the <strong className="text-slate-900">{selectedPlan}</strong> introductory
            plan. These prices are planned introductory rates. Online subscription checkout is not available yet, so selecting a plan does not create a subscription or charge a payment method. The application uses Supabase for account and workspace data.
          </p>
          <p>
            You can test every workflow—clients, creators, content assets, usage rights, campaign
            clearance, and expiry monitoring—directly in the interactive dashboard.
          </p>
          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => setInfoModal(null)}
              className="rounded-md border border-slate-300 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => {
                setInfoModal(null);
                onEnterDashboard('overview');
              }}
              className="rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
            >
              Explore Dashboard
            </button>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={infoModal === 'resources'}
        onClose={() => setInfoModal(null)}
        title="Agency Licensing Guides"
        subtitle="Practical checklists for US, UK, and Australian creator partnerships"
      >
        <div className="divide-y divide-slate-200 text-xs">
          <div className="py-3 first:pt-0">
            <h4 className="font-semibold text-slate-900">
              Paid Social Whitelisting vs. Organic Repost Rights
            </h4>
            <p className="mt-1 leading-relaxed text-slate-600">
              Always log paid advertising separately from organic permissions, including exact
              platforms (Meta Ads, TikTok Spark Ads, YouTube) and strict end dates.
            </p>
          </div>
          <div className="py-3">
            <h4 className="font-semibold text-slate-900">
              Cross-Border Territory Clauses (US, UK, AU)
            </h4>
            <p className="mt-1 leading-relaxed text-slate-600">
              Confirm regional licensing matches your media buying target before running multi-market
              campaigns. Never assume domestic rights cover international paid spend.
            </p>
          </div>
          <div className="py-3 last:pb-0">
            <h4 className="font-semibold text-slate-900">
              Pre-Flight Campaign Clearance Checklist
            </h4>
            <p className="mt-1 leading-relaxed text-slate-600">
              Verify asset status, start/expiration coverage through campaign end date, and signed
              permission evidence before sending deliverables to paid media teams.
            </p>
          </div>
        </div>
      </Modal>

      <Modal
        isOpen={infoModal === 'privacy' || infoModal === 'terms'}
        onClose={() => setInfoModal(null)}
        title={infoModal === 'privacy' ? 'Privacy Notice' : 'Terms of Use'}
      >
        <div className="space-y-3 text-xs leading-relaxed text-slate-600">
          {infoModal === 'privacy' ? (
            <>
              <p>
                When you create an account or use an authenticated agency workspace, account authentication and workspace data are processed and stored through Supabase. Contact form submissions are also stored in the Creator Rights Manager contact inquiries database.
                
              </p>
              <p>
                The sample workspace contains example records. Do not enter confidential or personal information into the sample workspace. For details about data handling, contact the Creator Rights Manager team.
              </p>
            </>
          ) : (
            <>
              <p>
                Creator Rights Manager is structured to help agencies organize licensing terms,
                permission evidence, and expiration dates. It is an operational tracking tool and
                does not constitute legal advice.
              </p>
              <p>
                Always review underlying talent agreements with qualified legal counsel in your
                operating jurisdiction (United States, United Kingdom, or Australia).
              </p>
            </>
          )}
        </div>
      </Modal>

      <Modal
        isOpen={infoModal === 'contact'}
        onClose={() => setInfoModal(null)}
        title="Contact Creator Rights Manager"
        subtitle="Tell us a little about your team. We’ll follow up about a product walkthrough."
      >
        {contactSubmitted ? (
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-2.5 rounded-md border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" />
              <div>
                <p className="font-semibold">Your inquiry has been submitted</p>
                <p className="mt-1 text-emerald-800">
                  Your inquiry has been saved. Our team can review it in the contact inquiries database.
                </p>
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                className="rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleContactSubmit} className="space-y-3.5 text-xs">
            {contactError && (
              <div className="flex items-center gap-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{contactError}</span>
              </div>
            )}
            <div>
              <label className="block font-medium text-slate-700 mb-1">Full Name</label>
              <input
                type="text"
                value={contactForm.name}
                onChange={(e) => setContactForm({ ...contactForm, name: e.target.value })}
                placeholder="Jordan Taylor"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Work Email</label>
              <input
                type="email"
                value={contactForm.email}
                onChange={(e) => setContactForm({ ...contactForm, email: e.target.value })}
                placeholder="jordan@agency.co.uk"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Agency Name</label>
              <input
                type="text"
                value={contactForm.agency}
                onChange={(e) => setContactForm({ ...contactForm, agency: e.target.value })}
                placeholder="Northbridge Social"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Company Type</label>
              <select
                value={contactForm.companyType}
                onChange={(e) => setContactForm({ ...contactForm, companyType: e.target.value })}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="">Select your company type</option>
                <option value="UGC agency">UGC agency</option>
                <option value="Influencer marketing agency">Influencer marketing agency</option>
                <option value="Performance marketing agency">Performance marketing agency</option>
                <option value="Brand / in-house team">Brand / in-house team</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Creators managed</label>
              <select
                value={contactForm.creatorVolume}
                onChange={(e) => setContactForm({ ...contactForm, creatorVolume: e.target.value })}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              >
                <option value="">Select a range</option>
                <option value="1-10">1–10</option>
                <option value="11-50">11–50</option>
                <option value="51-150">51–150</option>
                <option value="151-500">151–500</option>
                <option value="500+">500+</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">How can we help?</label>
              <textarea
                rows={3}
                value={contactForm.message}
                onChange={(e) => setContactForm({ ...contactForm, message: e.target.value })}
                placeholder="What would you like to improve about your rights workflow?"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-xs text-slate-900 focus:border-indigo-600 focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setInfoModal(null)}
                className="rounded-md border border-slate-300 px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={contactSubmitting}
                className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {contactSubmitting ? 'Submitting…' : 'Submit Inquiry'}
              </button>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
};
