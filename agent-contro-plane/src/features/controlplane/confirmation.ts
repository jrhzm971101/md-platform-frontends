import { h } from 'vue';
import { Delete, EditPen, InfoFilled, WarningFilled } from '@element-plus/icons-vue';
import { ElMessageBox } from 'element-plus';

export type ConfirmTone = 'primary' | 'warning' | 'danger';

export interface ConfirmActionOptions {
  title: string;
  message: string;
  detail?: string | null;
  items?: string[];
  confirmText?: string;
  cancelText?: string;
  tone?: ConfirmTone;
}

export interface PromptActionOptions {
  title: string;
  description: string;
  initialValue?: string;
  placeholder?: string;
  confirmText?: string;
  cancelText?: string;
  validate?: (value: string) => string | boolean;
}

export interface AlertActionOptions {
  title: string;
  message: string;
  detail?: string | null;
  items?: string[];
  confirmText?: string;
  tone?: Exclude<ConfirmTone, 'danger'>;
}

function buttonType(tone: ConfirmTone): 'primary' | 'warning' | 'danger' {
  return tone;
}

function dialogClass(suffix: string, tone?: ConfirmTone): string {
  return `md-dialog md-dialog--${suffix}${tone ? ` md-dialog--${tone}` : ''}`;
}

function renderIcon(tone: ConfirmTone, prompt = false) {
  const icon = prompt
    ? EditPen
    : tone === 'danger'
      ? Delete
      : tone === 'warning'
        ? WarningFilled
        : InfoFilled;
  return h('span', {
    class: ['ui-confirm__icon', `is-${tone}`],
    'aria-hidden': 'true',
  }, [h(icon, { size: 18 })]);
}

function renderBody(options: {
  message: string;
  detail?: string | null;
  items?: string[];
  tone?: ConfirmTone;
  prompt?: boolean;
}) {
  const tone = options.tone ?? 'primary';
  const detail = options.detail?.trim();
  return h('div', { class: 'ui-confirm' }, [
    renderIcon(tone, options.prompt),
    h('div', { class: 'ui-confirm__copy' }, [
      h('p', { class: 'ui-confirm__message' }, options.message),
      detail ? h('p', { class: 'ui-confirm__detail' }, detail) : null,
      options.items?.length
        ? h('ul', { class: 'ui-confirm__list' }, options.items.map((item) => h('li', item)))
        : null,
    ]),
  ]);
}

export async function confirmAction(options: ConfirmActionOptions): Promise<boolean> {
  const tone = options.tone ?? 'primary';
  try {
    await ElMessageBox.confirm(
      renderBody({
        message: options.message,
        detail: options.detail,
        items: options.items,
        tone,
      }),
      options.title,
      {
        customClass: dialogClass('confirm', tone),
        confirmButtonText: options.confirmText ?? '确认',
        cancelButtonText: options.cancelText ?? '取消',
        confirmButtonType: buttonType(tone),
        cancelButtonType: 'default',
        distinguishCancelAndClose: true,
        closeOnClickModal: false,
        closeOnPressEscape: true,
        autofocus: tone !== 'danger',
      },
    );
    return true;
  } catch {
    return false;
  }
}

export async function promptAction(options: PromptActionOptions): Promise<string | null> {
  try {
    const result = await ElMessageBox.prompt(
      renderBody({
        message: options.description,
        tone: 'primary',
        prompt: true,
      }),
      options.title,
      {
        customClass: dialogClass('prompt', 'primary'),
        confirmButtonText: options.confirmText ?? '保存',
        cancelButtonText: options.cancelText ?? '取消',
        confirmButtonType: 'primary',
        cancelButtonType: 'default',
        inputValue: options.initialValue ?? '',
        inputPlaceholder: options.placeholder ?? '',
        inputValidator: options.validate,
        distinguishCancelAndClose: true,
        closeOnClickModal: false,
        closeOnPressEscape: true,
      },
    );
    return result.value;
  } catch {
    return null;
  }
}

export async function alertAction(options: AlertActionOptions): Promise<void> {
  const tone = options.tone ?? 'primary';
  await ElMessageBox.alert(
    renderBody({
      message: options.message,
      detail: options.detail,
      items: options.items,
      tone,
    }),
    options.title,
    {
      customClass: dialogClass('alert', tone),
      confirmButtonText: options.confirmText ?? '知道了',
      confirmButtonType: tone === 'warning' ? 'warning' : 'primary',
      closeOnClickModal: false,
      closeOnPressEscape: true,
    },
  ).catch(() => undefined);
}
