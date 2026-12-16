import { useEffect, useState } from 'react';
import { getStorage } from '../shared/storage';
import { t } from '../shared/i18n';
import { DEFAULT_TOXIC_SETTINGS, README_THRESHOLDS, TOXIC_LABELS } from '../shared/toxic';
import type { ToxicLabel, ToxicResponse, ToxicSettings, ToxicSettingsPatch } from '../shared/toxic';
import type { Message } from '../shared/types';

export default function ToxicOptions() {
  const [settings, setSettings] = useState<ToxicSettings>(structuredClone(DEFAULT_TOXIC_SETTINGS));
  const [baseline, setBaseline] = useState<ToxicSettings>();
  const [thresholdDrafts, setThresholdDrafts] = useState<Partial<Record<ToxicLabel, string>>>({});
  const [status, setStatus] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState<ToxicResponse | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void getStorage('toxicSettings').then(value => { setSettings(value); setBaseline(value); });
  }, []);

  useEffect(() => { setResult(null); }, [settings, thresholdDrafts, text]);

  function setThreshold(label: ToxicLabel, value: number | undefined) {
    const thresholds = { ...settings.thresholds };
    if (value === undefined) delete thresholds[label];
    else thresholds[label] = value;
    setSettings({ ...settings, thresholds });
    setThresholdDrafts(drafts => ({ ...drafts, [label]: undefined }));
    setStatus('');
  }

  async function save() {
    if (!baseline) return;
    const thresholds: ToxicSettingsPatch['thresholds'] = {};
    for (const label of TOXIC_LABELS) {
      const draft = thresholdDrafts[label];
      const enabled = settings.thresholds[label] !== undefined;
      const value = enabled && draft !== undefined ? Number(draft) : settings.thresholds[label];
      if (value !== undefined && (!Number.isFinite(value) || value <= 0 || value > 1)) {
        setStatus(t('ai_threshold_invalid'));
        return;
      }
      if (value !== baseline.thresholds[label]) thresholds[label] = value ?? null;
    }
    const patch: ToxicSettingsPatch = { thresholds };
    if (settings.enabled !== baseline.enabled) patch.enabled = settings.enabled;
    if (settings.backend !== baseline.backend) patch.backend = settings.backend;
    if (settings.downloadMissingModel !== baseline.downloadMissingModel) patch.downloadMissingModel = settings.downloadMissingModel;

    setBusy(true);
    try {
      const response = await chrome.runtime.sendMessage({ type: 'UPDATE_TOXIC_SETTINGS', patch } satisfies Message);
      if (!response?.ok) throw Error('Settings update failed');
      setBaseline(response.settings);
      setSettings(response.settings);
      setThresholdDrafts({});
      setStatus(t('ai_saved'));
    } catch {
      setStatus(t('ai_unavailable'));
    } finally { setBusy(false); }
  }

  async function health() {
    setResult(null);
    setBusy(true);
    setStatus(t('ai_preparing'));
    try {

      const response = await chrome.runtime.sendMessage({ type: 'TOXIC_HEALTH' } satisfies Message);
      setStatus(response?.ok ? t('ai_ready_backend', response.backend) : t(response?.error === 'idle' ? 'ai_idle' : 'ai_unavailable'));
    } catch { setStatus(t('ai_unavailable')); }
    finally { setBusy(false); }
  }

  async function test() {
    setStatus('');
    setBusy(true);
    setResult(null);
    try {
      setResult(await chrome.runtime.sendMessage({ type: 'JUDGE_TOXIC', text } satisfies Message));
    } catch { setResult({ ok: false, error: 'unavailable' }); }
    finally { setBusy(false); }
  }

  if (!baseline) return <p>{t('loading')}</p>;
  return <section><fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
    <p role="note" style={{ padding: 12, background: '#FFF7ED', lineHeight: 1.7 }}>{t('ai_experimental')}</p>
    <p style={{ fontSize: 13, lineHeight: 1.7 }}>{t('ai_description')}</p>
    <p style={{ fontSize: 12, color: '#6B7280', lineHeight: 1.7 }}>{t('ai_caveat')}</p>
    <label><input type="checkbox" checked={settings.enabled}
        onChange={e => { setSettings({ ...settings, enabled: e.target.checked }); setStatus(''); }} /> {t('ai_enable')}</label>
    <p style={{ fontSize: 12 }}>{t('ai_threshold_hint')}</p>
    <label style={{ display: 'block', margin: '12px 0' }}><input type="checkbox"
      checked={settings.downloadMissingModel !== false}
      onChange={e => { setSettings({ ...settings, downloadMissingModel: e.target.checked }); setStatus(''); }} />
      {t('ai_download')}
    </label>
    <p style={{ fontSize: 12 }}>{t('ai_download_hint')}</p>
    <p style={{ fontSize: 12 }}>{t('ai_lifecycle')}</p>
    <p>{t('ai_model_info')}</p>
    <label>{t('ai_backend')} <select value={settings.backend ?? 'auto'} onChange={e => { setSettings({ ...settings, backend: e.target.value as 'auto' | 'webgpu' | 'wasm' }); setStatus(''); }}>
      <option value="auto">{t('ai_backend_auto')}</option><option value="webgpu">{t('ai_backend_gpu')}</option><option value="wasm">{t('ai_backend_cpu')}</option>
    </select></label>
    <p style={{ fontSize: 12 }}>{t('ai_backend_hint')}</p>
    <button onClick={() => { setSettings({ ...settings, thresholds: structuredClone(DEFAULT_TOXIC_SETTINGS.thresholds) }); setThresholdDrafts({}); setStatus(''); }}>{t('ai_preset_benchmark')}</button>
    <button onClick={() => { setSettings({ ...settings, thresholds: { ...README_THRESHOLDS } }); setThresholdDrafts({}); setStatus(''); }}>{t('ai_preset_reasons')}</button>
    <p style={{ fontSize: 12 }}>{t('ai_preset_hint')}</p>
    {TOXIC_LABELS.map(label => <div key={label} style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '10px 0' }}>
      <label style={{ flex: 1 }}><input type="checkbox" checked={settings.thresholds[label] !== undefined}
          onChange={e => setThreshold(label, e.target.checked ? DEFAULT_TOXIC_SETTINGS.thresholds[label] ?? 0.7 : undefined)} /> {t(`ai_label_${label}`)}</label>
      <input aria-label={`${t(`ai_label_${label}`)} ${t('ai_threshold')}`} type="number" min="0.000001" max="1" step="any"
          disabled={settings.thresholds[label] === undefined} value={thresholdDrafts[label] ?? settings.thresholds[label] ?? 0.7}
          onChange={e => {
            const value = e.target.value;
            setThresholdDrafts(drafts => ({ ...drafts, [label]: value }));
            setStatus('');
          }} style={{ width: 65 }} />
    </div>)}
    <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
      <button disabled={busy} onClick={() => void save()}>{t('ai_save')}</button>
      <button disabled={busy} onClick={() => void health()}>{t('ai_check')}</button>
    </div>
    <p role="status">{status}</p>
    <p><a href="privacy.html" target="_blank" rel="noreferrer">{t('privacy_link')}</a></p>
    <hr />
    <p style={{ fontSize: 12 }}>{t('ai_test_hint')}</p>
    <textarea aria-label={t('ai_test_input')} value={text} maxLength={2000} rows={3}
        style={{ width: '100%', boxSizing: 'border-box' }} onChange={e => setText(e.target.value)} />
    <button disabled={busy || !text.trim()} onClick={() => void test()}>{t('ai_test')}</button>
    {result && (result.ok ? <ul>{TOXIC_LABELS.map(label => <li key={label}>
      {t(`ai_label_${label}`)}: {(result.scores[label] * 100).toFixed(1)}%
    </li>)}</ul> : <p role="alert">{t(result.error === 'disabled' ? 'ai_test_disabled' : result.error === 'idle' ? 'ai_idle' : 'ai_unavailable')}</p>)}
  </fieldset></section>;
}
