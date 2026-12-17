import { useEffect, useState } from 'react';
import { defaults, preferences, type Option } from '../shared/rules';
import { t } from '../shared/i18n';
import type { Message } from '../shared/types';

export default function Preferences() {
  const [values, setValues] = useState<typeof defaults>();
  const [error, setError] = useState(false);
  useEffect(() => {
    let stale = false;
    const sync = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && changes.preferences) {
        stale = true;
        setValues(preferences(changes.preferences.newValue));
      }
    };
    chrome.storage.onChanged.addListener(sync);
    void chrome.storage.local.get('preferences').then(data => {
      if (!stale) setValues(preferences(data.preferences));
    }).catch(() => setError(true));
    return () => { stale = true; chrome.storage.onChanged.removeListener(sync); };
  }, []);

  async function change(key: Option, value: boolean) {
    if (!values) return;
    setValues({ ...values, [key]: value });
    const result = await chrome.runtime.sendMessage({ type: 'SET_OPTION', key, value } satisfies Message)
      .catch(() => undefined);
    if (!result?.ok) {
      setValues(current => current && current[key] === value ? { ...current, [key]: values[key] } : current);
    }
    setError(!result?.ok);
  }

  return <div style={{ padding: 24, color: '#374151' }}>
    <p style={{ marginBottom: 16, lineHeight: 1.6 }}>{t('rules_intro')}</p>
    {error && <p role="alert">{t('storage_update_failed')}</p>}
    {(Object.keys(defaults) as Option[]).map(key =>
      <label key={key} style={{ display: 'flex', gap: 10, padding: '10px 0', cursor: 'pointer' }}>
        <input type="checkbox" name={key} checked={values?.[key] ?? false} disabled={!values}
          onChange={e => void change(key, e.target.checked)} />
        {t('rule_' + key)}
      </label>)}
  </div>;
}
