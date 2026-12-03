import { apiJson, buildUrl } from '@/lib/apiClient';
import {
  reportHistory,
  reportSchedules,
  reportTemplates,
  specialReportTemplates,
} from './mock/dataset';
import { USE_MOCK, mockResolve } from './mock/runtime';
import type {
  ReportRecord,
  ReportSchedule,
  ReportSectionKey,
  ReportTemplate,
  SpecialReportTemplate,
} from './types';

export async function fetchReportTemplates(): Promise<ReportTemplate[]> {
  if (USE_MOCK) return mockResolve(reportTemplates);
  return apiJson<ReportTemplate[]>(buildUrl('/api/reports/templates'));
}

export async function fetchReportSchedules(project: string): Promise<ReportSchedule[]> {
  if (USE_MOCK) return mockResolve(reportSchedules);
  return apiJson<ReportSchedule[]>(buildUrl('/api/reports/schedules', { project }));
}

export async function fetchReportHistory(project: string): Promise<ReportRecord[]> {
  if (USE_MOCK) {
    return mockResolve(reportHistory.filter((item) => item.project === project));
  }
  return apiJson<ReportRecord[]>(buildUrl('/api/reports/history', { project }));
}

export async function fetchSpecialTemplates(): Promise<SpecialReportTemplate[]> {
  if (USE_MOCK) return mockResolve([...specialReportTemplates].sort((a, b) => b.usageCount - a.usageCount));
  return apiJson<SpecialReportTemplate[]>(buildUrl('/api/reports/specials'));
}

export interface QuickReportInput {
  title: string;
  project: string;
  range: [string, string];
  sections: ReportSectionKey[];
  format: ReportRecord['format'];
  /** 是否生成后立刻推送。 */
  push: boolean;
  channels: ReportSchedule['channels'];
  receivers: string[];
}

export async function generateReport(input: QuickReportInput): Promise<ReportRecord> {
  if (USE_MOCK) {
    if (input.sections.length === 0) throw new Error('至少选择一个报表章节');
    if (Date.parse(input.range[0]) > Date.parse(input.range[1])) {
      throw new Error('起始日期不能晚于结束日期');
    }
    const record: ReportRecord = {
      id: Math.max(...reportHistory.map((item) => item.id)) + 1,
      title: input.title,
      templateName: '自定义报表',
      project: input.project,
      range: `${input.range[0]} ~ ${input.range[1]}`,
      generatedAt: new Date().toISOString(),
      operator: 'tanghu',
      size: `${(0.8 + input.sections.length * 0.3).toFixed(1)} MB`,
      format: input.format,
      status: 'running',
      failReason: null,
    };
    reportHistory.unshift(record);
    return mockResolve(record, 900);
  }
  return apiJson<ReportRecord>(buildUrl('/api/reports/generate'), {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function toggleSchedule(id: number, enabled: boolean): Promise<ReportSchedule> {
  if (USE_MOCK) {
    const schedule = reportSchedules.find((item) => item.id === id);
    if (!schedule) throw new Error(`mock 数据里没有推送任务 #${id}`);
    schedule.enabled = enabled;
    return mockResolve(schedule, 200);
  }
  return apiJson<ReportSchedule>(buildUrl(`/api/reports/schedules/${id}/enabled`), {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  });
}

export async function runScheduleNow(id: number): Promise<ReportRecord> {
  if (USE_MOCK) {
    const schedule = reportSchedules.find((item) => item.id === id);
    if (!schedule) throw new Error(`mock 数据里没有推送任务 #${id}`);
    const created: ReportRecord = {
      id: Math.max(...reportHistory.map((item) => item.id)) + 1,
      title: `${schedule.templateName} · 手动触发`,
      templateName: schedule.templateName,
      project: 'MTN-Uganda',
      range: `${new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)} ~ ${new Date().toISOString().slice(0, 10)}`,
      generatedAt: new Date().toISOString(),
      operator: 'tanghu',
      size: '1.4 MB',
      format: 'PDF',
      status: 'running',
      failReason: null,
    };
    reportHistory.unshift(created);
    schedule.lastRunAt = created.generatedAt;
    schedule.lastStatus = 'running';
    return mockResolve(created, 700);
  }
  return apiJson<ReportRecord>(buildUrl(`/api/reports/schedules/${id}/run`), { method: 'POST' });
}

export interface ReportTemplateInput {
  name: string;
  category: string;
  desc: string;
  /** 章节顺序即渲染顺序，所以要保序存下来。 */
  sections: ReportSectionKey[];
  owner: string;
}

/**
 * 模板的增删改。
 *
 * 内置模板只允许改章节构成、不允许删除 —— 内置模板被定时任务按 id 引用，
 * 删掉会让推送任务在下一次触发时找不到模板。要「删」就先复制成自定义模板。
 */
export async function createReportTemplate(input: ReportTemplateInput): Promise<ReportTemplate> {
  if (USE_MOCK) {
    if (!input.name.trim()) throw new Error('模板名不能为空');
    if (reportTemplates.some((item) => item.name === input.name)) {
      throw new Error(`模板「${input.name}」已存在`);
    }
    if (input.sections.length === 0) throw new Error('至少选择一个章节');
    const created: ReportTemplate = {
      id: Math.max(...reportTemplates.map((item) => item.id)) + 1,
      ...input,
      builtin: false,
      updatedAt: new Date().toISOString(),
    };
    reportTemplates.push(created);
    return mockResolve(created, 400);
  }
  return apiJson<ReportTemplate>(buildUrl('/api/reports/templates'), {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function updateReportTemplate(
  id: number,
  input: ReportTemplateInput,
): Promise<ReportTemplate> {
  if (USE_MOCK) {
    const template = reportTemplates.find((item) => item.id === id);
    if (!template) throw new Error(`mock 数据里没有模板 #${id}`);
    if (input.sections.length === 0) throw new Error('至少选择一个章节');
    Object.assign(template, input, { updatedAt: new Date().toISOString() });
    return mockResolve(template, 400);
  }
  return apiJson<ReportTemplate>(buildUrl(`/api/reports/templates/${id}`), {
    method: 'PUT',
    body: JSON.stringify(input),
  });
}

export async function deleteReportTemplate(id: number): Promise<void> {
  if (USE_MOCK) {
    const template = reportTemplates.find((item) => item.id === id);
    if (!template) throw new Error(`mock 数据里没有模板 #${id}`);
    if (template.builtin) throw new Error(`内置模板「${template.name}」不允许删除`);
    const used = reportSchedules.filter((item) => item.templateId === id).length;
    if (used > 0) throw new Error(`仍有 ${used} 个定时推送任务引用该模板，请先改绑模板`);
    reportTemplates.splice(reportTemplates.indexOf(template), 1);
    return mockResolve(undefined, 300);
  }
  return apiJson<void>(buildUrl(`/api/reports/templates/${id}`), { method: 'DELETE' });
}

/** 复制模板：内置模板不能改，复制一份自定义模板再改是唯一的出路。 */
export async function duplicateReportTemplate(id: number): Promise<ReportTemplate> {
  if (USE_MOCK) {
    const template = reportTemplates.find((item) => item.id === id);
    if (!template) throw new Error(`mock 数据里没有模板 #${id}`);
    let name = `${template.name} 副本`;
    let suffix = 2;
    while (reportTemplates.some((item) => item.name === name)) {
      name = `${template.name} 副本 ${suffix}`;
      suffix += 1;
    }
    const copy: ReportTemplate = {
      ...template,
      id: Math.max(...reportTemplates.map((item) => item.id)) + 1,
      name,
      builtin: false,
      updatedAt: new Date().toISOString(),
    };
    reportTemplates.push(copy);
    return mockResolve(copy, 400);
  }
  return apiJson<ReportTemplate>(buildUrl(`/api/reports/templates/${id}/duplicate`), {
    method: 'POST',
  });
}