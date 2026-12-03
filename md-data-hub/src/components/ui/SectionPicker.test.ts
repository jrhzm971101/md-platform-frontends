/**
 * 章节选择器的顺序语义。
 *
 * 这一组测试盯的是一个容易退化的点：序号必须按章节定义的固定顺序算，
 * 而不是用户点击的先后。报表渲染顺序由后端按章节定义走，
 * 两边不一致时用户勾出来的 1/2/3 会和最终文件里的顺序对不上。
 */
import { describe, expect, it } from 'vitest';
import { mount } from '@vue/test-utils';
import SectionPicker from './SectionPicker.vue';
import { REPORT_SECTIONS } from '@/lib/reports';
import type { ReportSectionKey } from '@/api/types';

function mountPicker(modelValue: ReportSectionKey[] = [], readonly = false) {
  const wrapper = mount(SectionPicker, {
    props: {
      modelValue,
      readonly,
      'onUpdate:modelValue': (value: ReportSectionKey[]) => wrapper.setProps({ modelValue: value }),
    },
  });
  return wrapper;
}

const rows = (wrapper: ReturnType<typeof mountPicker>) => wrapper.findAll('button.sec');

describe('SectionPicker', () => {
  it('为每一节渲染一行，行数等于章节总数', () => {
    expect(rows(mountPicker())).toHaveLength(REPORT_SECTIONS.length);
  });

  it('勾选顺序不影响结果顺序：后点的靠前的章节要排到前面', () => {
    // 已经勾了最后两节，再点最前面的一节 —— 结果必须是「按章节定义排好序」的
    const wrapper = mountPicker(['model_monitor', 'team_actions']);
    rows(wrapper)[0].trigger('click');
    const emitted = wrapper.emitted('update:modelValue')!.at(-1)![0] as ReportSectionKey[];
    expect(emitted).toEqual(['summary', 'model_monitor', 'team_actions']);
  });

  it('点击已勾选的行会取消勾选', () => {
    const wrapper = mountPicker(['core_kpi']);
    const index = REPORT_SECTIONS.findIndex((item) => item.key === 'core_kpi');
    rows(wrapper)[index].trigger('click');
    const emitted = wrapper.emitted('update:modelValue')!.at(-1)![0] as ReportSectionKey[];
    expect(emitted).toEqual([]);
  });

  it('序号只标在已勾选的章节上，且是它在最终报表里的位置', () => {
    const wrapper = mountPicker(['summary', 'alert_digest']);
    const labels = wrapper.findAll('.sec__ord').map((node) => node.text());
    expect(labels).toEqual(['1', '2']);
  });

  it('全选后再次点击变成全不选', async () => {
    const wrapper = mountPicker();
    await wrapper.find('button.sec__all').trigger('click');
    let emitted = wrapper.emitted('update:modelValue')!.at(-1)![0] as ReportSectionKey[];
    expect(emitted).toEqual(REPORT_SECTIONS.map((item) => item.key));

    await wrapper.find('button.sec__all').trigger('click');
    emitted = wrapper.emitted('update:modelValue')!.at(-1)![0] as ReportSectionKey[];
    expect(emitted).toEqual([]);
  });

  it('只读模式下点击不改动模型，也不显示全选按钮', async () => {
    const wrapper = mountPicker(['summary'], true);
    await rows(wrapper)[1].trigger('click');
    expect(wrapper.emitted('update:modelValue')).toBeUndefined();
    expect(wrapper.find('button.sec__all').exists()).toBe(false);
  });
});
