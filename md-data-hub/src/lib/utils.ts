/** 类名拼接：过滤掉 false / undefined，避免模板里写三元表达式。 */
export function cx(...values: Array<string | false | null | undefined>): string {
  return values.filter(Boolean).join(' ');
}

/** 空值兜底显示。 */
export function orDash(value: unknown): string {
  if (value === null || value === undefined || value === '') return '—';
  return String(value);
}
