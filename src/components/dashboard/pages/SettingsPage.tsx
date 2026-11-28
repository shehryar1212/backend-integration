import React, { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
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
  const { state, updateSettings } = useWorkspace();
  const [agencyName, setAgencyName] = useState(state.settings.agencyName);
  const [workspaceRegion, setWorkspaceRegion] = useState(state.settings.workspaceRegion);
  const [expiringSoonWindowDays, setExpiringSoonWindowDays] = useState(
    state.settings.expiringSoonWindowDays
  );
  const [defaultTerritory, setDefaultTerritory] = useState(state.settings.defaultTerritory);
  const [savedNotice, setSavedNotice] = useState(false);
  const [noticeMessage, setNoticeMessage] = useState('');
  const [saveError, setSaveError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  useEffect(() => {
    setAgencyName(state.settings.agencyName);
    setWorkspaceRegion(state.settings.workspaceRegion);
    setExpiringSoonWindowDays(state.settings.expiringSoonWindowDays);
    setDefaultTerritory(state.settings.defaultTerritory);
  }, [state.settings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice(false);
    setSaveError('');

    if (
      !Number.isInteger(expiringSoonWindowDays) ||
      expiringSoonWindowDays < 7 ||
      expiringSoonWindowDays > 90
    ) {
      setSaveError('Expiring Soon Threshold must be a whole number from 7 to 90.');
      return;
    }

    setIsSaving(true);
    try {
      await updateSettings({
        agencyName: agencyName.trim() || 'Northbridge Social',
        workspaceRegion,
        expiringSoonWindowDays,
        defaultTerritory,
      });
      setNoticeMessage('Settings saved.');
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 3000);
    } catch (error) {
      setSaveError(
        error instanceof Error ? error.message : 'Unable to save workspace settings.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-slate-900">
          Workspace Settings
        </h1>
        <p className="mt-0.5 text-xs text-slate-500">
          Configure organization defaults and expiry alert thresholds.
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
                {noticeMessage}
              </span>
            )}
            {saveError && (
              <span role="alert" className="font-medium text-red-600">
                {saveError}
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={isSaving}
            className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSaving ? 'Saving...' : 'Save Settings'}
          </button>
        </div>
      </form>

    </div>
  );
};
