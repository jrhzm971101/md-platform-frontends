import { describe, expect, it } from 'vitest';
import {
  emptyProgress,
  gradeChoice,
  gradeFill,
  isBlankCorrect,
  loadProgress,
  normalizeAnswer,
  recordAnswer,
  saveProgress,
  summarize,
  toggleFavorite,
} from './model';
import type { StudyQuestion } from './model';

const choice: StudyQuestion = {
  uid: 'q-0001',
  sourceId: 1,
  chapterId: 'general',
  chapterName: '第一章 总论',
  type: 'choice',
  stem: '示例单选题',
  options: ['甲', '乙', '丙'],
  correct: 1,
};

const fill: StudyQuestion = {
  uid: 'q-0002',
  sourceId: 2,
  chapterId: 'general',
  chapterName: '第一章 总论',
  type: 'fill',
  stem: '经络包括______和______。',
  blanks: [['经脉'], ['络脉']],
};

describe('学习平台判题', () => {
  it('单选题按选项索引判题', () => {
    expect(gradeChoice(choice, 1)).toBe(true);
    expect(gradeChoice(choice, 0)).toBe(false);
    expect(gradeChoice(choice, null)).toBe(false);
  });

  it('填空题忽略空白与常见标点', () => {
    expect(normalizeAnswer(' 经脉， ')).toBe('经脉');
    expect(isBlankCorrect('经 脉', ['经脉'])).toBe(true);
    expect(isBlankCorrect('血脉', ['经脉'])).toBe(false);
    expect(isBlankCorrect('', ['经脉'])).toBe(false);
  });

  it('填空必须全部正确', () => {
    expect(gradeFill(fill, ['经脉', '络脉'])).toEqual({ correct: true, results: [true, true] });
    expect(gradeFill(fill, ['经脉', '孙络'])).toEqual({ correct: false, results: [true, false] });
  });
});

describe('学习进度存储', () => {
  it('记录作答、收藏并汇总正确率', () => {
    let progress = emptyProgress();
    progress = recordAnswer(progress, 'q-0001', false, 0);
    progress = recordAnswer(progress, 'q-0001', true, 1);
    progress = recordAnswer(progress, 'q-0002', false);
    progress = toggleFavorite(progress, 'q-0001');
    const summary = summarize(progress, [choice, fill]);
    expect(summary).toMatchObject({
      answered: 2,
      correct: 1,
      wrong: 1,
      attempts: 3,
      favorites: 1,
      accuracy: 50,
    });
  });

  it('收藏可以再次点击取消', () => {
    const progress = toggleFavorite(toggleFavorite(emptyProgress(), 'q-0001'), 'q-0001');
    expect(progress.favorites).toEqual([]);
  });

  it('进度可从 localStorage 恢复', () => {
    localStorage.clear();
    const saved = recordAnswer(emptyProgress(), 'q-0001', true, 1);
    saveProgress(saved);
    expect(loadProgress()).toEqual(saved);
  });
});
