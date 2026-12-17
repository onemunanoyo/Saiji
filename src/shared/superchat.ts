export const modes = ['normal', 'amount', 'plain', 'hidden'] as const;
export type SuperChat = typeof modes[number];

export function superChatMode(value: unknown): SuperChat {
  return modes.find(mode => mode === value) ?? 'normal';
}
