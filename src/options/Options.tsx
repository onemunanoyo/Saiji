import { useEffect, useRef, useState } from 'react';
import type { Message, NgWord, NgWordPlatform, StorageSchema } from '../shared/types';
import { getStorage } from '../shared/storage';
import { t } from '../shared/i18n';
import { isImeComposing } from '../shared/keyboard';

import Preferences from './Preferences';
import { normalizeWord as normalize } from '../shared/rules';

type Tab = 'ngwords' | 'blacklist' | 'rules';

// プラットフォームトグル: both → youtube_live → twitch → youtube_normal
const PLATFORM_CYCLE: NgWordPlatform[] = ['both', 'youtube_live', 'twitch', 'youtube_normal'];

const PLATFORM_LABEL: Record<NgWordPlatform, string> = {
  both:           'platform_label_both',
  youtube_live:   'platform_label_youtube_live',
  twitch:         'platform_label_twitch',
  youtube_normal: 'platform_label_youtube_normal',
};

const PLATFORM_STYLE: Record<NgWordPlatform, React.CSSProperties> = {
  both:           { background: '#E5E7EB', color: '#374151' },
  youtube_live:   { background: '#DC2626', color: '#fff' },
  twitch:         { background: '#7C3AED', color: '#fff' },
  youtube_normal: { background: '#0284C7', color: '#fff' },
};

export default function Options() {
  const [tab,       setTab]       = useState<Tab>('ngwords');
  const [ngWords,   setNgWords]   = useState<NgWord[]>([]);
  const [bannedIds, setBannedIds] = useState<string[]>([]);
  const [auto, setAuto] = useState<StorageSchema['autoMutes']>([]);
  const [legacy, setLegacy] = useState<string[]>([]);
  const [input,     setInput]     = useState('');
  const [platform,  setPlatform]  = useState<NgWordPlatform>('both');
  const [error,     setError]     = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const syncLists = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === 'local' && (changes.autoMutes || changes.legacyMutes || changes.bannedIds || changes.ngWords)) void loadAll();
    };
    chrome.storage.onChanged.addListener(syncLists);
    void loadAll();
    return () => chrome.storage.onChanged.removeListener(syncLists);
  }, []);

  async function loadAll() {
    const [ng, bl, timed, old] = await Promise.all([
      getStorage('ngWords'),
      getStorage('bannedIds'), getStorage('autoMutes'), getStorage('legacyMutes'),
    ]);
    setNgWords(ng);
    setBannedIds(bl);
    setAuto(timed);
    setLegacy(old);
  }

  function muteLabel(id: string) {
    const timed = auto.find(mute => mute.id === id);
    if (timed) return t('mute_until') + ' ' + new Date(timed.until).toLocaleString();
    return t(legacy.includes(id) ? 'mute_old' : 'mute_manual');
  }

  async function updateList(message: Message): Promise<boolean> {
    const response = await chrome.runtime.sendMessage(message).catch(() => undefined);
    if (response?.ok) return true;
    setError(t('storage_update_failed'));
    return false;
  }

  function cyclePlatform() {
    const idx = PLATFORM_CYCLE.indexOf(platform);
    setPlatform(PLATFORM_CYCLE[(idx + 1) % PLATFORM_CYCLE.length]);
  }

  async function handleAdd() {
    const word = input.trim();
    if (!word) { setError(t('error_empty_word')); return; }
    if (ngWords.some(w => normalize(w.word) === normalize(word) && w.platform === platform)) {
      setError(t('error_duplicate_word')); return;
    }
    const draft = input;
    if (!await updateList({ type: 'ADD_NG_WORD', word: { word, platform } })) return;
    setInput(current => current === draft ? '' : current);
    setError('');
    await loadAll();
    inputRef.current?.focus();
  }

  async function handleRemoveNg(word: string, plt: NgWordPlatform) {
    if (!await updateList({ type: 'REMOVE_NG_WORD', word: { word, platform: plt } })) return;
    await loadAll();
  }

  async function handleRemoveBan(id: string) {
    if (!await updateList({ type: 'REMOVE_FROM_BLACKLIST', authorId: id })) return;
    await loadAll();
  }

  return (
      <div style={s.page}>
        <div style={s.card}>

          <div style={s.header}>
            <h1 style={s.title}>{t('options_title')}</h1>
          </div>

          <div style={s.tabs}>
            {(['ngwords', 'blacklist', 'rules'] as Tab[]).map(t_ => (
                <button key={t_} style={{ ...s.tab, ...(tab === t_ ? s.tabActive : {}) }} onClick={() => setTab(t_)}>
                  {t_ === 'ngwords'
                    ? t('tab_ngwords', String(ngWords.length))
                    : t_ === 'blacklist' ? t('tab_blacklist', String(bannedIds.length)) : t('tab_rules')}
                </button>
            ))}
          </div>

          {error && <p role="alert" style={s.error}>{error}</p>}

          {tab === 'rules' && <Preferences />}
          {tab === 'ngwords' && (
              <div style={s.body}>

                {/* 入力行 */}
                <div style={s.inputRow}>
                  {/* プラットフォームトグル */}
                  <button
                      style={{ ...s.platformBtn, ...PLATFORM_STYLE[platform] }}
                      onClick={cyclePlatform}
                      title={t('platform_toggle_title')}
                  >
                    {t(PLATFORM_LABEL[platform])}
                  </button>
                  <input
                      ref={inputRef}
                      style={s.input}
                      value={input}
                      onChange={e => { setInput(e.target.value); setError(''); }}
                      onKeyDown={e => { if (isImeComposing(e.nativeEvent)) return; if (e.key === 'Enter') handleAdd(); }}
                      placeholder={t('ng_input_placeholder')}
                  />
                  <button style={s.addBtn} onClick={handleAdd}>{t('add_button')}</button>
                </div>

                {/* トグルの説明 */}
                <p style={s.hint}>
                  {platform === 'both'           && t('platform_hint_both')}
                  {platform === 'youtube_live'   && t('platform_hint_youtube_live')}
                  {platform === 'twitch'         && t('platform_hint_twitch')}
                  {platform === 'youtube_normal' && t('platform_hint_youtube_normal')}
                </p>

                {ngWords.length === 0
                    ? <p style={s.empty}>{t('ng_empty')}</p>
                    : <ul style={s.list}>
                      {ngWords.map((ng, i) => (
                          <li key={i} style={s.item}>
                            {/* プラットフォームバッジ */}
                            <span style={{ ...s.badge, ...PLATFORM_STYLE[ng.platform] }}>
                        {t(PLATFORM_LABEL[ng.platform])}
                      </span>
                            <span style={s.wordText}>{ng.word}</span>
                            <button style={s.delBtn} onClick={() => handleRemoveNg(ng.word, ng.platform)}>{t('delete_button')}</button>
                          </li>
                      ))}
                    </ul>
                }
              </div>
          )}

          {tab === 'blacklist' && (
              <div style={s.body}>
                {bannedIds.length === 0
                    ? <p style={s.empty}>{t('blacklist_empty')}</p>
                    : <ul style={s.list}>
                      {bannedIds.map(id => (
                          <li key={id} style={s.item}>
                            <span style={{ ...s.wordText, fontFamily: 'monospace', fontSize: 12 }}>{id.includes('\u001f') ? id.replace('\u001f', ': ') : `${id} (${t('blacklist_legacy')})`}</span>
                            <small>{muteLabel(id)}</small>
                            <button
                                style={{ ...s.delBtn, background: '#F0FDF4', color: '#16A34A' }}
                                onClick={() => handleRemoveBan(id)}
                            >
                              {t('remove_button')}
                            </button>
                          </li>
                      ))}
                    </ul>
                }
              </div>
          )}

        </div>
      </div>
  );
}

const s: Record<string, React.CSSProperties> = {
  page:        { minHeight: '100vh', background: '#F9FAFB', display: 'flex', justifyContent: 'center', padding: '32px 16px' },
  card:        { width: '100%', maxWidth: 560, background: '#fff', borderRadius: 12, border: '1px solid #E5E7EB', overflow: 'hidden' },
  header:      { padding: '20px 24px 16px', borderBottom: '1px solid #E5E7EB' },
  title:       { fontSize: 20, fontWeight: 700, color: '#1E1B4B', margin: 0 },
  tabs:        { display: 'flex', borderBottom: '1px solid #E5E7EB' },
  tab:         { flex: 1, padding: '12px 0', borderTop: 'none', borderLeft: 'none', borderRight: 'none',
    borderBottom: '2px solid transparent', background: 'none',
    fontSize: 14, color: '#6B7280', cursor: 'pointer', fontWeight: 500 },
  tabActive:   { color: '#4F46E5', borderBottom: '2px solid #4F46E5', fontWeight: 700 },
  body:        { padding: '20px 24px' },
  inputRow:    { display: 'flex', gap: 8, marginBottom: 6, alignItems: 'center' },
  platformBtn: { padding: '0 10px', height: 38, minWidth: 44, border: 'none', borderRadius: 8,
    fontSize: 13, fontWeight: 700, cursor: 'pointer', letterSpacing: 1, flexShrink: 0 },
  input:       { flex: 1, padding: '8px 12px', border: '1px solid #D1D5DB', borderRadius: 8, fontSize: 14, outline: 'none' },
  addBtn:      { padding: '8px 16px', background: '#4F46E5', color: '#fff', border: 'none',
    borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer', flexShrink: 0 },
  hint:        { fontSize: 11, color: '#9CA3AF', marginBottom: 8 },
  error:       { color: '#DC2626', fontSize: 12, marginBottom: 8 },
  empty:       { color: '#9CA3AF', fontSize: 14, textAlign: 'center', padding: '24px 0' },
  list:        { listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 6 },
  item:        { display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px',
    background: '#F9FAFB', borderRadius: 8, border: '1px solid #E5E7EB' },
  badge:       { fontSize: 11, fontWeight: 700, padding: '2px 7px', borderRadius: 99, flexShrink: 0, letterSpacing: 1 },
  wordText:    { fontSize: 14, color: '#374151', flex: 1 },
  delBtn:      { padding: '4px 12px', background: '#FEF2F2', color: '#DC2626', border: 'none',
    borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', flexShrink: 0 },
};
