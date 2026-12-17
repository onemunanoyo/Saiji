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
// Rhetorical questions require both a premise and a belittling conclusion.
// Do not skip an arbitrary clause or infer mockery from a question mark.
const shortfall = new RegExp('(?:何|[0-9]{1,5})(?:年|時間|ヶ月|か月|試合)(?:も|間)?' +
  '(?:練習して|練習してきて|やって|やってきて|プレイして|続けて)' + gap +
  '(?:その程度|そのレベル|その腕前|そのざま|それだけ|それ)' +
  '(?:なの|かよ|だけか|か|なん|なんか|ですか|[?])' + end);
const relevance = new RegExp(person + '(?:が|って|の)?(?:ここに|この枠に)?' +
  '(?:いる意味|居る意味|いる価値|存在価値)(?:なんて|って|が)?' +
  '(?:ある(?:の|ん|んか|わけ)?[?]|ある(?:のかよ|わけない)|ない(?:だろ|よな))' + end);
const sarcasticPraise = new RegExp('(?:逆に|むしろ)' + gap + '(?:ここまで|そこまで|こんなに|あそこまで)' +
  '(?:下手|へた|ヘタ|下手くそ|弱い|ミスする|外す|負ける)(?:なの|なこと|の|のは|のも|って|とは)' +
  gap + '(?:すごい|凄い|すげえ|すげぇ|天才)(?:ね|な|わ|だな)?' + end);
const mockTitle = new RegExp('(?:その|あの|そんな|あんな)(?:腕|腕前|実力|プレイ|成績|立ち回り|エイム|ダメージ量)で' +
  gap + '(?:よく|よくも)?(?:プロ(?:を)?名乗れる|プロ(?:ですか|なの)|偉そうにできる)' +
  '(?:ね|な|の|よな|んだね)?' + end);
const dismissiveAdvice = new RegExp(person + '(?:に(?:は)?|は)' + gap +
  '(?:無理|無理だ|向いてない|向いていない|才能がない)(?:から|し|んだから)' + gap +
  '(?:(?:別の|他の|違う)(?:仕事|職)(?:を)?探し|転職し|配信(?:を)?やめ)' +
  '(?:たら|たほうがいい|た方がいい)(?:どう|どうですか)?' + end);
const rhetoric = [shortfall, relevance, sarcasticPraise, mockTitle, dismissiveAdvice];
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
  if (options.criticism && (criticism.test(phrase) || indirect.test(phrase)
      || rhetoric.some(pattern => pattern.test(phrase)))) return 'preference';
  if ((options.orders && (order.test(phrase) || silence.test(phrase)))
      || (options.ranking && ranking.test(phrase))) return 'preference';
  return null;
}
