import type { NgWord, Platform, WatchMode } from './types';

export const defaults = {
  insults: true,
  demands: true,
  criticism: false,
  orders: false,
  ranking: false,
  looseSpacing: false,
  spam: true,
  repeats: false,
};
export type Preferences = typeof defaults;
export type Option = keyof Preferences;

export function preferences(raw: unknown): Preferences {
  const result = { ...defaults };
  if (raw && typeof raw === 'object') {
    for (const key of Object.keys(defaults) as Option[]) {
      const value = (raw as Record<string, unknown>)[key];
      if (typeof value === 'boolean') result[key] = value;
    }
  }
  return result;
}

export function normalizeWord(text: string): string {
  return text.replace(/[Ａ-Ｚａ-ｚ０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xfee0)).toLowerCase();
}

// Keep gaps short and local to a slot. Do not erase punctuation throughout
// a post or join unrelated clauses. NFKC has already folded width variants.
const gap = '[ 、,・.]{0,3}';
const target = '(?:お前|おまえ|オマエ|てめえ|てめぇ|テメェ|テメエ|貴様)';
const emphasis = '(?:(?:マジ|まじ|本当|ほんと|ホント)(?:で|に)?|さすがに|流石に|ガチで|がちで)?';
const lowSkill = '(?:下手|へた|ヘタ)(?:すぎる?|過ぎ)';
const address = target + '(?:は|さあ?|って)?' + gap + emphasis + gap;
const insult = new RegExp(address + '(?:' + lowSkill +
  '|(?:下手くそ|下手糞|へたくそ|ヘタクソ|無能|能無し|役立たず|ゴミ|クズ)' +
  '(?=$|[ !?。、,笑w]|だ(?:な|ろ|よ|わ|$)|すぎ|過ぎ|かよ|やな|って|とか|」))');
// An imperative followed by a quote still exposes the attack. A condition
// (配信するなら) or potential/negative form (死ねる、死ねない) is different.
const end = '(?=$|[ !?。、,.・ー〜~」』】)笑w]|草|って|とか|と言|とい[うっ]|なんて|など)';
const imperative = '(?:よな|よ[ぉお]*|や[ぁあ]*|な)?' + end;
const hostile = new RegExp('(?:^|[ 「『【(、,。!?]|' + address + ')(?:今すぐ|さっさと|とっとと)?' +
  '(?:死ね|しねよ|シネよ|消えろ(?:能無し)?|くたばれ|失せろ)' + imperative);
const demand = new RegExp('(?:引退(?:を)?' + gap + '(?:しろ|しちまえ|せえ)|配信(?:を)?' +
  gap + '(?:やめろ|辞めろ|やめちまえ|辞めちまえ|すんな|するな))' + imperative);
// A person must be the subject. A bare command can be game commentary.
// In particular, 来るなら and 出ていけない must not complete an imperative.
const person = '(?:' + target + '|テメー|てめー|あんた|君|きみ|アンタ|この配信者)';
const addressed = person + '(?:ら|たち)?(?:は|って|、)?' + gap;
const place = '(?:(?:この|ここの)?(?:枠|チャット|配信|コメ欄|コメント欄)から)?';
const leave = '(?:出て(?:い|行)?け|消え失せろ|失せろ|引っ込んでろ)';
const neverReturn = '(?:もう)?(?:二度と|2度と)(?:ここに)?(?:来るな|来んな|くるな|くんな)';
const exclusion = new RegExp(addressed + '(?:もう|今すぐ|さっさと)?' + gap +
  '(?:' + place + leave + '|' + neverReturn + ')' + imperative);
const noRight = new RegExp(person + '(?:に(?:は|なんか)?|は)' + gap +
  '(?:配信|実況|活動)(?:を)?する資格(?:なんて|は|が|も)?(?:ない|無い|ねえ|ねぇ)(?:ぞ|よ|だろ)?' + end);
// こいつ may also point to equipment or a character.
const contemptEnding =
  '(?:雑魚|ザコ|ざこ|無能|役立たず|足手まとい|クズ|ゴミ|能無し|使えない(?:奴|やつ))' +
  '(?:だ(?:な|ぞ|ろ|よ)?|すぎ(?:る)?|過ぎ|かよ|なの|やな)' + end;
const contempt = new RegExp(addressed + emphasis + gap + contemptEnding);
const indirect = new RegExp('(?:こいつ|コイツ)(?:は|って)?' + gap + emphasis + gap + contemptEnding);
const silence = new RegExp('(?:^|[ 「『【(、,。!?]|' + addressed + ')(?:もう|二度と|2度と|ずっと)?' +
  '(?:喋るな|しゃべるな|話すな|黙ってろ|黙っとけ|口出すな|口出しするな)' + imperative +
  '|(?:^|[ 「『【(、,。!?])(?:' + neverReturn + '|' + leave + ')' + imperative);
// Optional rules never create strikes. Keep the direction of the comparison:
// a first-person subject boasts, a first-person benchmark can be praise.
const criticism = new RegExp(lowSkill +
  '|(?:下手くそ|下手糞|へたくそ|ヘタクソ|ド下手|ど下手)(?=すぎ|過ぎ|かよ|だな|で草|' + end + ')' +
  '|(?:センス|才能)(?:が|も)?(?:ない|無い|なさすぎ|なさ過ぎ)' +
  '|(?:配信者?|実況|このゲーム)(?:に|には)?向いて(?:ない|無い|なさすぎ)' +
  '|(?:お前|おまえ|オマエ)(?:のせい(?:だぞ|だよ|だろ|やぞ)|が戦犯)' +
  '|(?:大)?戦犯(?:すぎ|過ぎ|だろ|だぞ|で草)');
// The clipped imperative しろ can run straight into a name or a long vowel.
// 行け also begins the potential 行ける and conditional 行けば.
const order = new RegExp('早くしろ|さっさと行け(?![るばなまてたず]|そう)|(?:早く|はやく|さっさと|とっとと)' + gap +
  '(?:しろ|やれ|行け|いけ|進めろ|始めろ|はじめろ|次行け|次いけ|戻れ|変えろ)' + imperative +
  '|(?:指示に従え|言うこと聞け|黙れ)' + imperative);
const better = '(?:上手い|うまい|上手かった|うまかった|上手くね|うまくね|マシ|まし)';
const side = '(?:の(?:方|ほう)が|のが)';
const ranking = new RegExp('(?:俺|私|僕|おれ|ぼく|自分)' + side + better +
  '|' + target + 'より(?:も)?' + gap + '(?:俺|おれ|私|僕|初心者|素人|小学生|幼稚園児|ai|bot)' +
  side + better);

export type Decision = 'personal' | 'attack' | 'preference' | null;
export function decide(text: string, words: NgWord[], platform: Platform, mode: WatchMode,
                       options: Preferences = defaults): Decision {
  if (!text) return null;
  const scope = platform === 'twitch' ? 'twitch' : mode === 'normal' ? 'youtube_normal' : 'youtube_live';
  const literal = normalizeWord(text);
  const compact = options.looseSpacing ? literal.replace(/[\s☆★・]/gu, '') : '';
  for (const entry of words) {
    if (entry.platform !== 'both' && entry.platform !== scope) continue;
    const word = normalizeWord(entry.word);
    if (word && (literal.includes(word) || compact.includes(word))) return 'personal';
  }
  const phrase = literal.normalize('NFKC');
  if ((options.insults && (insult.test(phrase) || hostile.test(phrase) || contempt.test(phrase) || exclusion.test(phrase)))
      || (options.demands && (demand.test(phrase) || noRight.test(phrase)))) return 'attack';
  if ((options.criticism && (criticism.test(phrase) || indirect.test(phrase))) || (options.orders && (order.test(phrase) || silence.test(phrase)))
      || (options.ranking && ranking.test(phrase))) return 'preference';
  return null;
}
