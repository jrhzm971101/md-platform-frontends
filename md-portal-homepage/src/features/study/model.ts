import rawBank from './data/questions.json';

export type QuestionType = 'choice' | 'fill';

export interface StudyChapter {
  id: string;
  name: string;
  short: string;
}

export interface StudyQuestion {
  uid: string;
  sourceId: number;
  chapterId: string;
  chapterName: string;
  type: QuestionType;
  stem: string;
  options?: string[];
  correct?: number;
  /** 每个空接受一个或多个参考答案；按空顺序排列。 */
  blanks?: string[][];
}

export interface QuestionBank {
  meta: {
    title: string;
    total: number;
    choice: number;
    fill: number;
  };
  chapters: StudyChapter[];
  questions: StudyQuestion[];
}

export const QUESTION_BANK = rawBank as unknown as QuestionBank;
export const CHAPTERS = QUESTION_BANK.chapters;
export const QUESTIONS = QUESTION_BANK.questions;

export type StudyMode = 'sequence' | 'random' | 'wrong' | 'favorite';

export interface StudyRecord {
  attempts: number;
  correctAttempts: number;
  lastCorrect: boolean;
  lastChoice?: number;
}

export interface StudyProgress {
  records: Record<string, StudyRecord>;
  favorites: string[];
}

export interface StudySummary {
  answered: number;
  correct: number;
  wrong: number;
  attempts: number;
  favorites: number;
  accuracy: number;
}

export interface FillGrade {
  correct: boolean;
  results: boolean[];
}

const STORAGE_KEY = 'md.study.progress.v1';

export function emptyProgress(): StudyProgress {
  return { records: {}, favorites: [] };
}

export function loadProgress(): StudyProgress {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return emptyProgress();
    const parsed = JSON.parse(raw) as Partial<StudyProgress>;
    const records: Record<string, StudyRecord> = {};
    if (parsed.records && typeof parsed.records === 'object') {
      for (const [uid, value] of Object.entries(parsed.records)) {
        if (!value || typeof value !== 'object') continue;
        const item = value as Partial<StudyRecord>;
        if (typeof item.attempts !== 'number' || typeof item.lastCorrect !== 'boolean') continue;
        records[uid] = {
          attempts: Math.max(1, item.attempts),
          correctAttempts: Math.max(0, Number(item.correctAttempts) || 0),
          lastCorrect: item.lastCorrect,
          ...(typeof item.lastChoice === 'number' ? { lastChoice: item.lastChoice } : {}),
        };
      }
    }
    const favorites = Array.isArray(parsed.favorites)
      ? [...new Set(parsed.favorites.filter((item): item is string => typeof item === 'string'))]
      : [];
    return { records, favorites };
  } catch {
    return emptyProgress();
  }
}

export function saveProgress(progress: StudyProgress): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(progress));
  } catch {
    // 浏览器禁用存储时仍允许本次会话继续刷题。
  }
}

export function recordAnswer(
  progress: StudyProgress,
  uid: string,
  correct: boolean,
  lastChoice?: number,
): StudyProgress {
  const previous = progress.records[uid];
  const next: StudyRecord = {
    attempts: (previous?.attempts ?? 0) + 1,
    correctAttempts: (previous?.correctAttempts ?? 0) + (correct ? 1 : 0),
    lastCorrect: correct,
    ...(lastChoice !== undefined ? { lastChoice } : {}),
  };
  return {
    records: { ...progress.records, [uid]: next },
    favorites: progress.favorites,
  };
}

export function toggleFavorite(progress: StudyProgress, uid: string): StudyProgress {
  const exists = progress.favorites.includes(uid);
  return {
    records: progress.records,
    favorites: exists
      ? progress.favorites.filter((item) => item !== uid)
      : [...progress.favorites, uid],
  };
}

export function summarize(progress: StudyProgress, questions: StudyQuestion[]): StudySummary {
  let answered = 0;
  let correct = 0;
  let attempts = 0;
  for (const question of questions) {
    const record = progress.records[question.uid];
    if (!record) continue;
    answered += 1;
    if (record.lastCorrect) correct += 1;
    attempts += record.attempts;
  }
  const known = new Set(questions.map((question) => question.uid));
  return {
    answered,
    correct,
    wrong: answered - correct,
    attempts,
    favorites: progress.favorites.filter((uid) => known.has(uid)).length,
    accuracy: answered > 0 ? Math.round((correct / answered) * 100) : 0,
  };
}

export function gradeChoice(question: StudyQuestion, selected: number | null): boolean {
  return question.type === 'choice'
    && selected !== null
    && selected === question.correct;
}

export function normalizeAnswer(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[\s，,。.、;；:：()（）"'“”‘’]/g, '');
}

export function isBlankCorrect(input: string, accepted: string[]): boolean {
  const user = normalizeAnswer(input);
  if (!user) return false;
  return accepted.some((answer) => {
    const expected = normalizeAnswer(answer);
    if (!expected) return false;
    if (user === expected) return true;
    if (user.length < 2 || expected.length < 2) return false;
    return user.includes(expected) || expected.includes(user);
  });
}

export function gradeFill(question: StudyQuestion, inputs: string[]): FillGrade {
  const blanks = question.blanks ?? [];
  const results = blanks.map((accepted, index) => isBlankCorrect(inputs[index] ?? '', accepted));
  return {
    correct: results.length > 0 && results.every(Boolean),
    results,
  };
}

export function shuffled<T>(items: T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
