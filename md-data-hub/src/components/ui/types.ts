/** 徽标取值集合，页面不要另造字面量。 */
export type BadgeVariant =
  | 'pri'
  | 'neutral'
  | 'ok'
  | 'warn'
  | 'err'
  | 'info'
  | 'off';

export type DotTone = 'ok' | 'run' | 'err' | 'wait';

export interface KVItem {
  label: string;
  value: string;
  mono?: boolean;
  badge?: { text: string; variant: BadgeVariant };
}

export interface BarRow {
  name: string;
  value: number;
  /** 0~1 */
  share: number;
  note?: string;
  tone?: DotTone;
}
