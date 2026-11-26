import React, { useState } from 'react';
import { CheckCircle2, Lock, RotateCcw } from 'lucide-react';
import { useWorkspace } from '../../../context/WorkspaceContext';
import { Territory } from '../../../types/domain';

const TERRITORIES: Territory[] = [
  'United States',
  'United Kingdom',
  'Australia',
  'US & UK',
  'US, UK & Australia',
  'Worldwide',
];

export const SettingsPage: React.FC = () => {
  const { state, updateSettings, resetWorkspaceData } = useWorkspace();
  const [agencyName, setAgencyName] = useState(state.settings.agencyName);
  const [workspaceRegion, setWorkspaceRegion] = useState(state.settings.workspaceRegion);
  const [expiringSoonWindowDays, setExpiringSoonWindowDays] = useState(
    state.settings.expiringSoonWindowDays
  );
  const [defaultTerritory, setDefaultTerritory] = useState(state.settings.defaultTerritory);
  const [savedNotice, setSavedNotice] = useState(false);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    updateSettings({
      agencyName: agencyName.trim() || 'Northbridge Social',
      workspaceRegion,
      expiringSoonWindowDays: Number(expiringSoonWindowDays) || 30,
      defaultTerritory,
    });
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 3000);
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
          Workspace Settings
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">
          Configure agency defaults, expiry alert thresholds, and prototype storage controls.
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="rounded-lg border border-slate-200 bg-white p-6 space-y-5 text-xs"
      >
        <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
          <div>
            <label className="block font-medium text-slate-700 mb-1">Agency Workspace Name</label>
            <input
              type="text"
              value={agencyName}
              onChange={(e) => setAgencyName(e.target.value)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Primary Agency Market</label>
            <select
              value={workspaceRegion}
              onChange={(e) =>
                setWorkspaceRegion(
                  e.target.value as 'United States' | 'United Kingdom' | 'Australia'
                )
              }
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            >
              <option value="United States">United States</option>
              <option value="United Kingdom">United Kingdom</option>
              <option value="Australia">Australia</option>
            </select>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">
              Expiring Soon Threshold (Days)
            </label>
            <input
              type="number"
              min={7}
              max={90}
              value={expiringSoonWindowDays}
              onChange={(e) => setExpiringSoonWindowDays(Number(e.target.value))}
              className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-slate-900 focus:border-indigo-600 focus:outline-none"
            />
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">Default Territory</label>
            <select
              value={defaultTerritory}
              onChange={(e) => setDefaultTerritory(e.target.value as Territory)}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-slate-900 focus:border-indigo-600 focus:outline-none"
            >
              {TERRITORIES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 pt-4">
          <div>
            {savedNotice && (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Settings saved to browser workspace
              </span>
            )}
          </div>
          <button
            type="submit"
            className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700"
          >
            Save Settings
          </button>
        </div>
      </form>

      {/* Architecture & Private Workspace Separation Note */}
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-3 text-xs">
        <div className="flex items-center gap-2 font-semibold text-slate-900">
          <Lock className="h-4 w-4 text-indigo-600" />
          <span>Prototype Persistence &amp; Future Backend Architecture</span>
        </div>
        <p className="leading-relaxed text-slate-600">
          This frontend prototype persists all clients, creators, content assets, usage rights, and
          campaigns locally in browser <code className="font-mono text-slate-800">localStorage</code>{' '}
          via <code className="font-mono text-slate-800">storageService</code>. Email alerts, live
          authentication, binary contract uploads, and multi-tenant private agency workspaces are
          intentionally separated so a backend API can be connected without rewriting UI components.
        </p>
        <div className="pt-2">
          <button
            type="button"
            onClick={() => {
              resetWorkspaceData();
              setAgencyName('Northbridge Social');
              setWorkspaceRegion('United States');
              setExpiringSoonWindowDays(30);
              setDefaultTerritory('US, UK & Australia');
              setSavedNotice(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Sample Workspace Data</span>
          </button>
        </div>
      </div>
    </div>
  );
};
