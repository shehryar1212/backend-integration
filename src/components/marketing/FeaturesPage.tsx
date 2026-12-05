import React, { useState } from 'react';
import {
  ArrowRight,
  CalendarClock,
  FileText,
  FolderOpen,
  Layers,
  Menu,
  ShieldCheck,
  X,
  Users,
} from 'lucide-react';
import { DashboardPage } from '../../types/domain';

interface FeaturesPageProps {
  onEnterDashboard: (page?: DashboardPage) => void;
  onOpenAuth: (mode: 'signup' | 'signin') => void;
}

const features: {
  title: string;
  description: string;
  detail: string;
  target: DashboardPage;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  {
    title: 'Creator Management',
    description: 'Keep creator profiles and collaboration details organized across brand clients.',
    detail: 'Maintain creator contact details and social accounts in one place, so your team can connect each creator to the right content and client.',
    target: 'creators',
    icon: Users,
  },
  {
    title: 'Content Library',
    description: 'Keep videos, images and post links connected to the creator and client they belong to.',
    detail: 'Use a central catalog to find content records and understand which permissions and campaigns relate to each asset.',
    target: 'content',
    icon: FolderOpen,
  },
  {
    title: 'Usage Rights Tracking',
    description: 'Record where, how and for how long each creator asset can be used.',
    detail: 'Track permitted platforms, organic or paid usage, geographic territory, license start and end dates, and other licensing conditions.',
    target: 'rights',
    icon: ShieldCheck,
  },
  {
    title: 'Contract & Evidence Storage',
    description: 'Keep supporting agreements and permission evidence attached to content records.',
    detail: 'Associate contracts, agreements, screenshots and other permission documentation with the relevant creator content.',
    target: 'documents',
    icon: FileText,
  },
  {
    title: 'Expiry Monitoring',
    description: 'See rights that are approaching their end date or have already expired.',
    detail: 'Review expiring and expired permissions before planning continued organic use or paid campaigns. Expiry status is visible in the workspace.',
    target: 'expiring',
    icon: CalendarClock,
  },
  {
    title: 'Campaign Clearance',
    description: 'Check whether content permissions cover a campaign before it launches.',
    detail: 'Review platform, usage type, territory and campaign dates against each asset’s recorded rights, then identify items that need attention.',
    target: 'campaigns',
    icon: Layers,
  },
];

export const FeaturesPage: React.FC<FeaturesPageProps> = ({
  onEnterDashboard,
  onOpenAuth,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
  <div className="crm-features min-h-screen bg-white text-slate-900">
    <header className="sticky top-0 z-40 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-3.5">
        <a href="/" className="font-display text-base font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Creator Rights Manager
        </a>
        <nav aria-label="Main navigation" className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600">
          <a href="/#product" className="hover:text-slate-900 hover:underline underline-offset-4">Product</a>
          <a href="/features" aria-current="page" className="font-semibold text-indigo-700">Features</a>
          <a href="/creator-usage-rights-management" className="hover:text-slate-900 hover:underline underline-offset-4">Rights Guide</a>
          <a href="/#pricing" className="hover:text-slate-900 hover:underline underline-offset-4">Pricing</a>
          <a href="/#resources" className="hover:text-slate-900 hover:underline underline-offset-4">Resources</a>
          <a href="/#signin" className="hover:text-slate-900 hover:underline underline-offset-4">Sign in</a>
        </nav>
        <div className="flex items-center gap-3 shrink-0">
          <button type="button" onClick={() => onOpenAuth('signup')} className="hidden sm:inline-flex items-center justify-center rounded-md bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700">
            Start free
          </button>
          <button type="button" onClick={() => setMobileMenuOpen((open) => !open)} aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={mobileMenuOpen} className="inline-flex md:hidden items-center justify-center rounded-md border border-slate-200 p-2 text-slate-700 hover:bg-slate-50">
            {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
          </button>
        </div>
      </div>
      {mobileMenuOpen && (
        <div className="border-t border-slate-200 bg-white px-6 py-4 md:hidden">
          <nav aria-label="Mobile navigation" className="flex flex-col gap-3 text-sm font-medium text-slate-700">
            <a href="/#product" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Product</a>
            <a href="/features" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Features</a>
            <a href="/creator-usage-rights-management" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Rights Guide</a>
            <a href="/#pricing" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Pricing</a>
            <a href="/#resources" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Resources</a>
            <a href="/#signin" onClick={() => setMobileMenuOpen(false)} className="py-1.5">Sign in</a>
            <button type="button" onClick={() => { setMobileMenuOpen(false); onOpenAuth('signup'); }} className="mt-2 self-center inline-flex items-center justify-center rounded-md bg-indigo-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-indigo-700">
              Start free
            </button>
          </nav>
        </div>
      )}
    </header>

    <main>
      <section className="crm-features-hero border-b border-slate-200 bg-slate-50/60">
        <div className="mx-auto max-w-4xl px-6 py-16 lg:py-20">
          <p className="text-xs font-medium text-indigo-700">
            Creator usage rights software for influencer and UGC agencies
          </p>
          <h1 className="mt-3 font-display text-4xl font-bold leading-tight tracking-tight text-slate-900 sm:text-5xl">
            Creator content rights, organized from approval to campaign.
          </h1>
          <p className="mt-5 max-w-3xl text-base leading-relaxed text-slate-600">
            Creator Rights Manager helps agency teams organize creator profiles, content assets,
            usage permissions, license dates and supporting documents in one workspace. Review
            recorded rights before content is used in a campaign.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => onOpenAuth('signup')}
              className="inline-flex items-center gap-2 rounded-md bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              Get started <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onEnterDashboard('overview')}
              className="rounded-md border border-slate-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Explore dashboard
            </button>
          </div>
        </div>
      </section>

      <section aria-labelledby="features-heading" className="crm-features-grid-section py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-6">
          <div className="max-w-2xl">
            <h2 id="features-heading" className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Features for managing creator usage rights
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              Keep the records behind creator licensing connected, so your team can review what
              each asset is cleared for and when its permission ends.
            </p>
          </div>
          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {features.map((feature) => {
              const Icon = feature.icon;

              return (
                <article key={feature.title} className="crm-feature-card rounded-lg border border-slate-200 bg-white p-6">
                  <div className="flex h-9 w-9 items-center justify-center rounded-md border border-slate-200 bg-slate-50 text-indigo-600">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-base font-semibold text-slate-900">{feature.title}</h3>
                  <p className="mt-2 text-sm font-medium leading-relaxed text-slate-700">{feature.description}</p>
                  <p className="mt-2 text-sm leading-relaxed text-slate-600">{feature.detail}</p>
                  <button
                    type="button"
                    onClick={() => onEnterDashboard(feature.target)}
                    className="mt-5 inline-flex items-center gap-1.5 text-xs font-medium text-indigo-600 hover:text-indigo-700"
                  >
                    View in dashboard <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      <section className="crm-features-workflow border-y border-slate-200 bg-slate-50/60 py-14">
        <div className="mx-auto max-w-4xl px-6">
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900">
            How the rights workflow fits together
          </h2>
          <ol className="mt-6 space-y-4 text-sm leading-relaxed text-slate-600">
            <li><span className="font-semibold text-slate-900">1. Add creators and brand clients.</span> Keep the people and organizations involved in each collaboration recorded.</li>
            <li><span className="font-semibold text-slate-900">2. Add content and its permissions.</span> Record the asset, allowed use, platforms, territory and license dates.</li>
            <li><span className="font-semibold text-slate-900">3. Attach supporting evidence.</span> Keep the relevant agreement or permission document with the content record.</li>
            <li><span className="font-semibold text-slate-900">4. Review rights before campaign launch.</span> Check recorded permissions against campaign requirements and dates.</li>
          </ol>
        </div>
      </section>

      <section aria-labelledby="faq-heading" className="crm-features-faq border-t border-slate-200 bg-slate-50/60 py-16">
        <div className="mx-auto max-w-4xl px-6">
          <h2 id="faq-heading" className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Frequently asked questions
          </h2>
          <div className="mt-8 divide-y divide-slate-200 border-y border-slate-200">
            <article className="py-5">
              <h3 className="text-base font-semibold text-slate-900">What does Creator Rights Manager help agencies track?</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">It helps teams organize creator profiles and content assets, record usage permissions such as platforms, usage types, territories and license dates, and keep related permission documents with each content record.</p>
            </article>
            <article className="py-5">
              <h3 className="text-base font-semibold text-slate-900">Can I check whether creator content is cleared for a campaign?</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">You can review recorded permissions against a campaign's platforms, usage types, territories and dates. The result depends on the accuracy and completeness of the rights information your team has entered.</p>
            </article>
            <article className="py-5">
              <h3 className="text-base font-semibold text-slate-900">Can I monitor creator content usage-right expiration dates?</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">Yes. The workspace helps you review rights that are approaching their end date or have already expired, so your team can check permissions before continuing to use an asset.</p>
            </article>
            <article className="py-5">
              <h3 className="text-base font-semibold text-slate-900">Can I keep contracts and permission evidence with content?</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">Yes. Supporting agreements and permission evidence can be attached to content records so the relevant documentation stays connected to the asset.</p>
            </article>
            <article className="py-5">
              <h3 className="text-base font-semibold text-slate-900">Does the software obtain usage rights or provide legal approval?</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">No. Creator Rights Manager helps organize and review the rights information your team records. Your agency remains responsible for obtaining valid permissions and confirming that each use complies with the applicable agreements and legal requirements.</p>
            </article>
          </div>
        </div>
      </section>

      <section className="crm-features-cta py-16">
        <div className="mx-auto max-w-4xl px-6 text-center">
          <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
            Know what each creator asset is cleared for.
          </h2>
          <p className="mt-3 text-sm leading-relaxed text-slate-600">
            Keep creator records, usage permissions and campaign checks together in one workspace.
          </p>
          <button
            type="button"
            onClick={() => onOpenAuth('signup')}
            className="mt-7 inline-flex items-center gap-2 rounded-md bg-indigo-600 px-6 py-3 text-sm font-semibold text-white hover:bg-indigo-700"
          >
            Get started <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </section>
    </main>

    <footer className="border-t border-slate-200 bg-slate-50 py-8">
      <div className="mx-auto flex max-w-7xl flex-col gap-3 px-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
        <span>Creator Rights Manager · Creator content licensing and usage-rights workspace.</span>
        <a href="/" className="font-medium text-indigo-700 hover:text-indigo-800">Back to homepage</a>
      </div>
    </footer>
  </div>
  );
};
