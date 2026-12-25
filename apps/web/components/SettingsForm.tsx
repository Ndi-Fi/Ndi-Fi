'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { useToast } from '@/components/ui/Toast';
import { useSettings } from '@/hooks/useSettings';
import {
  DEFAULT_SETTINGS,
  GAS_BOUNDS,
  validateGasFees,
  type GasMode,
  type Settings,
} from '@/lib/settings';
import {
  bpsToPercent,
  HIGH_SLIPPAGE_BPS,
  MAX_SLIPPAGE_BPS,
  MIN_SLIPPAGE_BPS,
  parseSlippagePercent,
  SLIPPAGE_PRESETS_BPS,
} from '@/lib/slippage';

const inputClass =
  'mt-1 w-full rounded-lg border border-gray-400 bg-white px-3 py-2 text-sm dark:border-gray-500 dark:bg-gray-800';
const errorClass = 'mt-1 text-sm text-red-700 dark:text-red-300';

type GasDraft = Pick<Settings, 'maxFeeGwei' | 'priorityFeeGwei'>;

/** Edits the stored preferences. Every valid change is saved immediately. */
export function SettingsForm() {
  const t = useTranslations('Settings');
  const { settings, updateSettings } = useSettings();
  const { showToast } = useToast();
  // Text being edited, which may be invalid. Null shows the stored value.
  const [slippageDraft, setSlippageDraft] = useState<string | null>(null);
  const [gasDraft, setGasDraft] = useState<GasDraft | null>(null);

  const { slippageBps, gasMode } = settings;
  const isPreset = (SLIPPAGE_PRESETS_BPS as readonly number[]).includes(slippageBps);
  const customSlippage = slippageDraft ?? (isPreset ? '' : bpsToPercent(slippageBps));
  const slippageInvalid =
    slippageDraft !== null && slippageDraft !== '' && parseSlippagePercent(slippageDraft) === null;

  const gas = gasDraft ?? settings;
  const gasError = validateGasFees(gas.maxFeeGwei, gas.priorityFeeGwei);

  const editSlippage = (value: string) => {
    setSlippageDraft(value);
    const bps = parseSlippagePercent(value);
    if (bps !== null) updateSettings({ slippageBps: bps });
  };

  const editGas = (patch: Partial<GasDraft>) => {
    const next: GasDraft = {
      maxFeeGwei: gas.maxFeeGwei,
      priorityFeeGwei: gas.priorityFeeGwei,
      ...patch,
    };
    setGasDraft(next);
    if (validateGasFees(next.maxFeeGwei, next.priorityFeeGwei) === null) updateSettings(next);
  };

  const reset = () => {
    setSlippageDraft(null);
    setGasDraft(null);
    updateSettings(DEFAULT_SETTINGS);
    showToast({ type: 'success', title: t('resetDone') });
  };

  return (
    <form className="space-y-8" onSubmit={(event) => event.preventDefault()}>
      <fieldset>
        <legend className="font-semibold">{t('slippage.title')}</legend>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('slippage.help')}</p>
        <div className="mt-3 flex flex-wrap gap-4">
          {SLIPPAGE_PRESETS_BPS.map((bps) => (
            <label key={bps} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="slippage"
                checked={slippageBps === bps && !slippageDraft}
                onChange={() => {
                  setSlippageDraft(null);
                  updateSettings({ slippageBps: bps });
                }}
              />
              {bpsToPercent(bps)}%
            </label>
          ))}
        </div>
        <label className="mt-3 block text-sm">
          {t('slippage.custom')}
          <input
            type="text"
            inputMode="decimal"
            autoComplete="off"
            value={customSlippage}
            onChange={(event) => editSlippage(event.target.value)}
            aria-invalid={slippageInvalid}
            aria-describedby={slippageInvalid ? 'slippage-error' : undefined}
            className={inputClass}
          />
        </label>
        {slippageInvalid && (
          <p id="slippage-error" role="alert" className={errorClass}>
            {t('slippage.invalid', {
              min: bpsToPercent(MIN_SLIPPAGE_BPS),
              max: bpsToPercent(MAX_SLIPPAGE_BPS),
              current: bpsToPercent(slippageBps),
            })}
          </p>
        )}
        {!slippageInvalid && slippageBps > HIGH_SLIPPAGE_BPS && (
          <p role="status" className="mt-1 text-sm text-yellow-800 dark:text-yellow-200">
            {t('slippage.high')}
          </p>
        )}
      </fieldset>

      <fieldset>
        <legend className="font-semibold">{t('gas.title')}</legend>
        <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">{t('gas.help')}</p>
        <div className="mt-3 flex gap-4">
          {(['auto', 'custom'] as GasMode[]).map((mode) => (
            <label key={mode} className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="gas-mode"
                checked={gasMode === mode}
                onChange={() => {
                  setGasDraft(null);
                  updateSettings({ gasMode: mode });
                }}
              />
              {t(`gas.${mode}`)}
            </label>
          ))}
        </div>
        {gasMode === 'custom' && (
          <>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              {(
                [
                  ['maxFeeGwei', 'maxFee'],
                  ['priorityFeeGwei', 'priorityFee'],
                ] as const
              ).map(([field, name]) => {
                const invalid =
                  gasError === name || (gasError === 'priorityAboveMax' && name === 'priorityFee');
                return (
                  <label key={field} className="block text-sm">
                    {t(`gas.${name}`)}
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      value={gas[field]}
                      onChange={(event) => editGas({ [field]: event.target.value })}
                      aria-invalid={invalid}
                      aria-describedby={invalid ? 'gas-error' : undefined}
                      className={inputClass}
                    />
                  </label>
                );
              })}
            </div>
            {gasError && (
              <p id="gas-error" role="alert" className={errorClass}>
                {gasError === 'priorityAboveMax'
                  ? t('gas.priorityAboveMax')
                  : t('gas.outOfBounds', {
                      field: t(`gas.${gasError}`),
                      min: String(GAS_BOUNDS[gasError].min),
                      max: String(GAS_BOUNDS[gasError].max),
                    })}
              </p>
            )}
          </>
        )}
      </fieldset>

      <fieldset>
        <legend className="font-semibold">{t('preferences.title')}</legend>
        <label className="mt-3 flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={settings.autoDismissToasts}
            onChange={(event) => updateSettings({ autoDismissToasts: event.target.checked })}
          />
          {t('preferences.autoDismiss')}
        </label>
      </fieldset>

      <div className="flex items-center gap-4">
        <button
          type="button"
          onClick={reset}
          className="rounded-lg border border-gray-400 px-4 py-2 text-sm font-medium dark:border-gray-500"
        >
          {t('reset')}
        </button>
        <p className="text-sm text-gray-600 dark:text-gray-400">{t('autosave')}</p>
      </div>
    </form>
  );
}
