import { describe, expect, it } from 'vitest';
import { REPORT_SECTIONS, reportSectionKeys, sectionLabel, sectionSummary } from './reports';
import type { ReportSectionKey } from '@/api/types';

describe('REPORT_SECTIONS', () => {
  it('第一个是执行摘要、最后一个是团队待办：先结论、再证据、最后行动项', () => {
    expect(REPORT_SECTIONS[0].key).toBe('summary');
    expect(REPORT_SECTIONS.at(-1)!.key).toBe('team_actions');
  });

  it('章节键不重复', () => {
    const keys = REPORT_SECTIONS.map((item) => item.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('每节都有中文名、口径说明与分组', () => {
    for (const item of REPORT_SECTIONS) {
      expect(item.label).toBeTruthy();
      expect(item.desc).toBeTruthy();
      expect(item.group).toBeTruthy();
    }
  });

  it('reportSectionKeys 与目录顺序一致，可直接当渲染顺序用', () => {
    expect(reportSectionKeys).toEqual(REPORT_SECTIONS.map((item) => item.key));
  });
});

describe('sectionLabel', () => {
  it('已知章节返回中文名', () => {
    expect(sectionLabel('core_kpi')).toBe('核心 KPI');
  });

  it('未知章节回落到键本身：后端加了新章节也不应该显示空白', () => {
    expect(sectionLabel('brand_new_section' as ReportSectionKey)).toBe('brand_new_section');
  });
});

describe('sectionSummary', () => {
  it('按传入顺序拼成一行，用中点分隔', () => {
    expect(sectionSummary(['summary', 'core_kpi'])).toBe('执行摘要 · 核心 KPI');
  });

  it('空数组给空串', () => {
    expect(sectionSummary([])).toBe('');
  });
});
