<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import BrandMark from '@/components/BrandMark.vue';
import { currentUser } from '@/lib/session';
import {
  CHAPTERS,
  QUESTION_BANK,
  QUESTIONS,
  emptyProgress,
  gradeChoice,
  gradeFill,
  loadProgress,
  recordAnswer,
  saveProgress,
  shuffled,
  summarize,
  toggleFavorite,
  type StudyMode,
  type StudyProgress,
  type StudyQuestion,
} from '@/features/study/model';

interface SessionAnswer {
  selectedIndex?: number;
  inputs?: string[];
  correct: boolean;
}

interface ModeTab {
  id: StudyMode;
  label: string;
  count?: number;
}

const progress = ref<StudyProgress>(loadProgress());
const mode = ref<StudyMode>('sequence');
const chapterId = ref('all');
const queue = ref<StudyQuestion[]>([]);
const currentIndex = ref(0);
const sessionAnswers = ref<Record<string, SessionAnswer>>({});
const draftChoice = ref<number | null>(null);
const draftInputs = ref<string[]>([]);
const validation = ref('');
const showSheet = ref(false);

const summary = computed(() => summarize(progress.value, QUESTIONS));

const chapterRows = computed(() =>
  CHAPTERS.map((chapter) => {
    const questions = QUESTIONS.filter((question) => question.chapterId === chapter.id);
    const done = questions.filter((question) => progress.value.records[question.uid]).length;
    return {
      ...chapter,
      total: questions.length,
      done,
      percent: questions.length > 0 ? Math.round((done / questions.length) * 100) : 0,
    };
  }),
);

const modeTabs = computed<ModeTab[]>(() => [
  { id: 'sequence', label: '顺序练习' },
  { id: 'random', label: '随机练习' },
  { id: 'wrong', label: '错题本', count: summary.value.wrong },
  { id: 'favorite', label: '收藏夹', count: summary.value.favorites },
]);

const currentQuestion = computed<StudyQuestion | null>(
  () => queue.value[currentIndex.value] ?? null,
);
const submittedAnswer = computed<SessionAnswer | undefined>(() =>
  currentQuestion.value ? sessionAnswers.value[currentQuestion.value.uid] : undefined,
);
const submitted = computed(() => Boolean(submittedAnswer.value));
const isFavorite = computed(() =>
  currentQuestion.value
    ? progress.value.favorites.includes(currentQuestion.value.uid)
    : false,
);
const stemParts = computed(() => currentQuestion.value?.stem.split(/_{3,}/) ?? []);
const blankCount = computed(() => currentQuestion.value?.blanks?.length ?? 0);
const fillGrade = computed(() => {
  const question = currentQuestion.value;
  if (!question || question.type !== 'fill' || !submittedAnswer.value) return null;
  return gradeFill(question, submittedAnswer.value.inputs ?? []);
});

const correctOptionText = computed(() => {
  const question = currentQuestion.value;
  if (!question || question.type !== 'choice' || question.correct === undefined) return '';
  return question.options?.[question.correct] ?? '';
});
const correctOptionLetter = computed(() => {
  const question = currentQuestion.value;
  return question?.correct === undefined ? '' : String.fromCharCode(65 + question.correct);
});

const displayName = computed(
  () => currentUser.value?.displayName || currentUser.value?.username || '学习者',
);
const userInitial = computed(() => displayName.value.slice(0, 1).toUpperCase());
const currentChapterName = computed(() =>
  chapterId.value === 'all'
    ? '全部题目'
    : chapterRows.value.find((item) => item.id === chapterId.value)?.name ?? '全部题目',
);
const primaryLabel = computed(() => {
  if (!submitted.value) return '确认答案';
  return currentIndex.value >= queue.value.length - 1 ? '查看答题卡' : '下一题';
});
const feedbackBrief = computed(() => {
  if (submittedAnswer.value?.correct) return '继续保持，记得及时回顾错题。';
  if (currentQuestion.value?.type === 'fill') return '已展示参考答案，请对照下方内容。';
  return '别灰心，正确答案已标出，记住后继续练习。';
});
const emptyTitle = computed(() => {
  if (mode.value === 'wrong') return '错题本是空的';
  if (mode.value === 'favorite') return '还没有收藏题目';
  return '当前范围没有题目';
});
const emptyDescription = computed(() => {
  if (mode.value === 'wrong') return '做错的题目会自动出现在这里，方便集中回顾。';
  if (mode.value === 'favorite') return '刷题时点击右上角收藏，重点题目会保存在这里。';
  return '换一个练习范围试试。';
});
const sheetDoneCount = computed(
  () => queue.value.filter((question) => sessionAnswers.value[question.uid]).length,
);

function rebuildQueue(resetIndex = true): void {
  let base: StudyQuestion[];
  if (mode.value === 'wrong') {
    base = QUESTIONS.filter(
      (question) => progress.value.records[question.uid]?.lastCorrect === false,
    );
  } else if (mode.value === 'favorite') {
    base = QUESTIONS.filter((question) => progress.value.favorites.includes(question.uid));
  } else {
    base = chapterId.value === 'all'
      ? QUESTIONS
      : QUESTIONS.filter((question) => question.chapterId === chapterId.value);
    if (mode.value === 'random') base = shuffled(base);
  }
  queue.value = base;
  if (resetIndex) currentIndex.value = 0;
  validation.value = '';
  loadDraft();
}

function loadDraft(): void {
  const question = currentQuestion.value;
  validation.value = '';
  if (!question) {
    draftChoice.value = null;
    draftInputs.value = [];
    return;
  }
  const saved = sessionAnswers.value[question.uid];
  draftChoice.value = saved?.selectedIndex ?? null;
  draftInputs.value = saved?.inputs
    ? [...saved.inputs]
    : Array.from({ length: question.blanks?.length ?? 0 }, () => '');
}

function setMode(next: StudyMode): void {
  if (mode.value === next) return;
  mode.value = next;
  if (next === 'wrong' || next === 'favorite') chapterId.value = 'all';
  rebuildQueue();
}

function selectChapter(id: string): void {
  chapterId.value = id;
  if (mode.value === 'wrong' || mode.value === 'favorite') mode.value = 'sequence';
  rebuildQueue();
}

function goSequence(): void {
  mode.value = 'sequence';
  chapterId.value = 'all';
  rebuildQueue();
}

function selectOption(index: number): void {
  if (submitted.value) return;
  draftChoice.value = index;
  validation.value = '';
}

function submitAnswer(): void {
  const question = currentQuestion.value;
  if (!question || submitted.value) return;
  let correct = false;
  let answer: SessionAnswer;
  if (question.type === 'choice') {
    if (draftChoice.value === null) {
      validation.value = '请先选择一个答案。';
      return;
    }
    correct = gradeChoice(question, draftChoice.value);
    answer = { selectedIndex: draftChoice.value, correct };
  } else {
    if (draftInputs.value.some((item) => !item.trim())) {
      validation.value = '请填写所有空格后再确认答案。';
      return;
    }
    correct = gradeFill(question, draftInputs.value).correct;
    answer = { inputs: [...draftInputs.value], correct };
  }
  sessionAnswers.value = { ...sessionAnswers.value, [question.uid]: answer };
  progress.value = recordAnswer(
    progress.value,
    question.uid,
    correct,
    question.type === 'choice' ? draftChoice.value ?? undefined : undefined,
  );
  saveProgress(progress.value);
  validation.value = '';
}

function primaryAction(): void {
  if (!currentQuestion.value) return;
  if (!submitted.value) {
    submitAnswer();
    return;
  }
  if (currentIndex.value >= queue.value.length - 1) {
    showSheet.value = true;
    return;
  }
  currentIndex.value += 1;
  loadDraft();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function prevQuestion(): void {
  if (currentIndex.value <= 0) return;
  currentIndex.value -= 1;
  loadDraft();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function goTo(index: number): void {
  if (index < 0 || index >= queue.value.length) return;
  currentIndex.value = index;
  loadDraft();
  showSheet.value = false;
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function toggleCurrentFavorite(): void {
  if (!currentQuestion.value) return;
  progress.value = toggleFavorite(progress.value, currentQuestion.value.uid);
  saveProgress(progress.value);
}

function resetProgress(): void {
  if (!window.confirm('确定清空本机保存的刷题记录、错题和收藏吗？')) return;
  progress.value = emptyProgress();
  sessionAnswers.value = {};
  saveProgress(progress.value);
  rebuildQueue();
}

function optionClass(index: number): string[] {
  const classes: string[] = [];
  if (!submitted.value && draftChoice.value === index) classes.push('is-selected');
  if (submitted.value) {
    if (currentQuestion.value?.correct === index) classes.push('is-correct');
    else if (submittedAnswer.value?.selectedIndex === index) classes.push('is-wrong');
  }
  return classes;
}

function blankInputClass(index: number): string[] {
  if (!submitted.value || !fillGrade.value) return [];
  return [fillGrade.value.results[index] ? 'is-correct' : 'is-wrong'];
}

function questionState(question: StudyQuestion): 'ok' | 'bad' | 'todo' {
  const session = sessionAnswers.value[question.uid];
  if (session) return session.correct ? 'ok' : 'bad';
  const record = progress.value.records[question.uid];
  if (record) return record.lastCorrect ? 'ok' : 'bad';
  return 'todo';
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && showSheet.value) showSheet.value = false;
}

onMounted(() => {
  rebuildQueue();
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="study-page">
    <header class="study-top">
      <router-link class="brand" to="/" aria-label="返回 Mindigital 统一控制台">
        <BrandMark :size="30" />
        <span class="brand__text">
          <b>Mindigital</b>
          <em>统一控制台</em>
        </span>
      </router-link>
      <span class="top-sep" aria-hidden="true"></span>
      <span class="top-title">学习平台</span>
      <span class="spacer"></span>
      <span class="who">
        <span class="who__avatar">{{ userInitial }}</span>
        <span class="who__name">{{ displayName }}</span>
      </span>
      <router-link class="btn btn--ghost" to="/">返回门户</router-link>
    </header>

    <main class="study-body">
      <div class="study-wrap">
        <section class="hero">
          <div class="hero__copy">
            <span class="hero__eyebrow">在线学习 · 专项训练</span>
            <h1>学习平台</h1>
            <p>按章节刷题、随机训练和错题回顾，学习记录自动保存在当前浏览器。</p>
          </div>
          <div class="stats">
            <div class="stat">
              <span>题库总量</span>
              <b>{{ QUESTION_BANK.meta.total }}</b>
              <em>单选 {{ QUESTION_BANK.meta.choice }} · 填空 {{ QUESTION_BANK.meta.fill }}</em>
            </div>
            <div class="stat">
              <span>已练题目</span>
              <b>{{ summary.answered }}</b>
              <em>累计作答 {{ summary.attempts }} 次</em>
            </div>
            <div class="stat">
              <span>当前正确率</span>
              <b>{{ summary.accuracy }}<small>%</small></b>
              <em>答对 {{ summary.correct }} 题</em>
            </div>
            <div class="stat">
              <span>待复习</span>
              <b>{{ summary.wrong }}</b>
              <em>收藏 {{ summary.favorites }} 题</em>
            </div>
          </div>
        </section>

        <div class="mode-bar">
          <div class="mode-tabs" role="tablist" aria-label="练习模式">
            <button
              v-for="tab in modeTabs"
              :key="tab.id"
              class="mode-tab"
              :class="{ on: mode === tab.id }"
              type="button"
              role="tab"
              :aria-selected="mode === tab.id"
              @click="setMode(tab.id)"
            >
              <span>{{ tab.label }}</span>
              <em v-if="tab.count !== undefined">{{ tab.count }}</em>
            </button>
          </div>
          <button class="btn btn--text reset-btn" type="button" @click="resetProgress">
            重置学习记录
          </button>
        </div>

        <div class="study-grid">
          <aside class="panel chapter-panel">
            <div class="panel-head">
              <div>
                <h2>练习范围</h2>
                <p v-if="mode === 'wrong' || mode === 'favorite'">
                  当前模式按全题库筛选
                </p>
                <p v-else>{{ currentChapterName }}</p>
              </div>
              <span class="panel-count">{{ QUESTION_BANK.meta.total }} 题</span>
            </div>
            <div class="chapter-list">
              <button
                class="chapter-item"
                :class="{
                  on: mode !== 'wrong' && mode !== 'favorite' && chapterId === 'all',
                }"
                type="button"
                @click="selectChapter('all')"
              >
                <span class="chapter-item__main">
                  <b>全部题目</b>
                  <em>{{ summary.answered }} / {{ QUESTION_BANK.meta.total }}</em>
                </span>
                <span class="chapter-progress">
                  <i
                    :style="{
                      width: `${Math.round((summary.answered / QUESTION_BANK.meta.total) * 100)}%`,
                    }"
                  ></i>
                </span>
              </button>
              <button
                v-for="chapter in chapterRows"
                :key="chapter.id"
                class="chapter-item"
                :class="{
                  on: mode !== 'wrong' && mode !== 'favorite' && chapterId === chapter.id,
                }"
                type="button"
                @click="selectChapter(chapter.id)"
              >
                <span class="chapter-item__main">
                  <b>{{ chapter.name }}</b>
                  <em>{{ chapter.done }} / {{ chapter.total }}</em>
                </span>
                <span class="chapter-progress">
                  <i :style="{ width: `${chapter.percent}%` }"></i>
                </span>
              </button>
            </div>
          </aside>

          <section class="panel quiz-panel">
            <template v-if="currentQuestion">
              <div class="quiz-meta">
                <span class="quiz-index">第 {{ currentIndex + 1 }} / {{ queue.length }} 题</span>
                <span class="pill pill--primary">
                  {{ currentQuestion.type === 'choice' ? '单选题' : '填空题' }}
                </span>
                <span class="pill">{{ currentQuestion.chapterName }}</span>
                <span class="spacer"></span>
                <button
                  class="fav-btn"
                  :class="{ on: isFavorite }"
                  type="button"
                  :aria-pressed="isFavorite"
                  @click="toggleCurrentFavorite"
                >
                  <span aria-hidden="true">{{ isFavorite ? '★' : '☆' }}</span>
                  {{ isFavorite ? '已收藏' : '收藏' }}
                </button>
              </div>

              <div class="quiz-progress" aria-hidden="true">
                <span
                  :style="{ width: `${((currentIndex + 1) / queue.length) * 100}%` }"
                ></span>
              </div>

              <div class="question-card">
                <div class="stem">
                  <template v-for="(part, index) in stemParts" :key="index">
                    <span>{{ part }}</span>
                    <span v-if="index < stemParts.length - 1" class="blank-chip">
                      {{ index + 1 }}
                    </span>
                  </template>
                </div>

                <div v-if="currentQuestion.type === 'choice'" class="options">
                  <button
                    v-for="(option, index) in currentQuestion.options"
                    :key="index"
                    class="option"
                    :class="optionClass(index)"
                    type="button"
                    :disabled="submitted"
                    @click="selectOption(index)"
                  >
                    <span class="option__letter">{{ String.fromCharCode(65 + index) }}</span>
                    <span class="option__text">{{ option }}</span>
                    <span
                      v-if="submitted && currentQuestion.correct === index"
                      class="option__mark"
                      aria-label="正确答案"
                    >
                      ✓
                    </span>
                    <span
                      v-else-if="submitted && submittedAnswer?.selectedIndex === index"
                      class="option__mark"
                      aria-label="你的选择"
                    >
                      ✕
                    </span>
                  </button>
                </div>

                <div v-else class="fill-area">
                  <p class="fill-hint">请按顺序填写下方空格，确认后可查看参考答案。</p>
                  <div class="fill-grid" :class="{ 'fill-grid--single': blankCount === 1 }">
                    <label v-for="(_, index) in currentQuestion.blanks" :key="index" class="fill-item">
                      <span>第 {{ index + 1 }} 空</span>
                      <input
                        v-model="draftInputs[index]"
                        class="input"
                        :class="blankInputClass(index)"
                        type="text"
                        :placeholder="`请输入第 ${index + 1} 空答案`"
                        :disabled="submitted"
                        autocomplete="off"
                        @keyup.enter="primaryAction"
                      />
                    </label>
                  </div>
                </div>

                <p v-if="validation" class="validation" role="alert">{{ validation }}</p>

                <div
                  v-if="submitted"
                  class="feedback"
                  :class="submittedAnswer?.correct ? 'feedback--ok' : 'feedback--bad'"
                  role="status"
                >
                  <div class="feedback__head">
                    <span class="feedback__icon" aria-hidden="true">
                      {{ submittedAnswer?.correct ? '✓' : '✕' }}
                    </span>
                    <div>
                      <strong>{{ submittedAnswer?.correct ? '回答正确' : '回答错误' }}</strong>
                      <p>{{ feedbackBrief }}</p>
                    </div>
                  </div>
                  <div v-if="currentQuestion.type === 'choice'" class="feedback__answer">
                    正确答案：
                    <b>{{ correctOptionLetter }}. {{ correctOptionText }}</b>
                  </div>
                  <div v-else class="feedback__answer feedback__answer--fill">
                    <div v-for="(accepted, index) in currentQuestion.blanks" :key="index">
                      <span>第 {{ index + 1 }} 空：</span>
                      <b>{{ accepted.join(' / ') }}</b>
                      <em v-if="fillGrade && !fillGrade.results[index]">
                        你的答案：{{ submittedAnswer?.inputs?.[index] || '未填写' }}
                      </em>
                    </div>
                  </div>
                </div>
              </div>

              <footer class="quiz-actions">
                <button
                  class="btn btn--ghost"
                  type="button"
                  :disabled="currentIndex === 0"
                  @click="prevQuestion"
                >
                  上一题
                </button>
                <button class="btn btn--ghost" type="button" @click="showSheet = true">
                  答题卡
                </button>
                <span class="spacer"></span>
                <button class="btn btn--primary btn--lg" type="button" @click="primaryAction">
                  {{ primaryLabel }}
                </button>
              </footer>
            </template>

            <div v-else class="empty-state">
              <div class="empty-icon" aria-hidden="true">✓</div>
              <h2>{{ emptyTitle }}</h2>
              <p>{{ emptyDescription }}</p>
              <button class="btn btn--primary" type="button" @click="goSequence">
                去顺序练习
              </button>
            </div>
          </section>
        </div>

        <footer class="study-foot">学习记录仅保存在当前浏览器 · 学习平台</footer>
      </div>
    </main>

    <Teleport to="body">
      <div v-if="showSheet" class="sheet-mask" @click.self="showSheet = false">
        <div class="sheet" role="dialog" aria-modal="true" aria-label="答题卡">
          <header class="sheet__head">
            <div>
              <h2>答题卡</h2>
              <p>共 {{ queue.length }} 题 · 本次已作答 {{ sheetDoneCount }} 题</p>
            </div>
            <button class="sheet__close" type="button" aria-label="关闭答题卡" @click="showSheet = false">
              ×
            </button>
          </header>
          <div class="sheet__legend">
            <span><i class="dot dot--ok"></i>答对</span>
            <span><i class="dot dot--bad"></i>答错</span>
            <span><i class="dot dot--todo"></i>未作答</span>
            <span><i class="dot dot--current"></i>当前题</span>
          </div>
          <div class="sheet__grid">
            <button
              v-for="(question, index) in queue"
              :key="question.uid"
              class="sheet-item"
              :class="[
                `is-${questionState(question)}`,
                { 'is-current': index === currentIndex },
              ]"
              type="button"
              @click="goTo(index)"
            >
              {{ index + 1 }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.study-page {
  display: flex;
  flex-direction: column;
  min-height: 100%;
  background: var(--bg);
}

.study-top {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  gap: var(--s3);
  height: var(--top-h);
  padding: 0 var(--s7);
  border-bottom: 1px solid var(--bd);
  background: var(--panel);
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--t1);
}
.brand:hover {
  color: var(--t1);
}
.brand__text {
  display: flex;
  flex-direction: column;
  line-height: 1.2;
}
.brand__text b {
  font-size: 14px;
  font-weight: 600;
  letter-spacing: -0.01em;
}
.brand__text em {
  color: var(--t3);
  font-style: normal;
  font-size: 11px;
}
.top-sep {
  width: 1px;
  height: 18px;
  background: var(--bd);
}
.top-title {
  color: var(--t2);
  font-size: 14px;
  font-weight: 500;
}
.who {
  display: flex;
  align-items: center;
  gap: var(--s2);
}
.who__avatar {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 50%;
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 13px;
  font-weight: 600;
}
.who__name {
  color: var(--t2);
  font-size: 13px;
  font-weight: 500;
}

.study-body {
  flex: 1;
  padding: var(--s6) var(--s7) 56px;
}
.study-wrap {
  max-width: var(--wrap);
  margin: 0 auto;
}

.hero {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--s6);
  padding: var(--s6) var(--s7);
  border: 1px solid var(--bd);
  border-radius: var(--r-xl);
  background:
    radial-gradient(680px 280px at 0% 0%, #edeefe 0%, rgba(237, 238, 254, 0) 72%),
    radial-gradient(560px 260px at 100% 100%, #fbeef5 0%, rgba(251, 238, 245, 0) 70%),
    var(--panel);
}
.hero__copy {
  min-width: 0;
}
.hero__eyebrow {
  display: inline-flex;
  align-items: center;
  min-height: 24px;
  padding: 0 9px;
  border-radius: 999px;
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 600;
}
.hero h1 {
  margin: var(--s3) 0 var(--s2);
  font-size: clamp(24px, 2.6vw, 32px);
  font-weight: 650;
  letter-spacing: -0.035em;
}
.hero p {
  margin: 0;
  color: var(--t2);
  font-size: 14px;
  line-height: 1.7;
}
.stats {
  display: grid;
  grid-template-columns: repeat(4, minmax(112px, 1fr));
  gap: var(--s3);
  min-width: 470px;
}
.stat {
  padding: 13px 14px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: rgba(255, 255, 255, 0.78);
}
.stat span {
  display: block;
  color: var(--t3);
  font-size: 12px;
}
.stat b {
  display: block;
  margin: 5px 0 2px;
  color: var(--t1);
  font-size: 24px;
  font-weight: 650;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.stat b small {
  margin-left: 2px;
  color: var(--t3);
  font-size: 13px;
  font-weight: 500;
}
.stat em {
  display: block;
  overflow: hidden;
  color: var(--t3);
  font-style: normal;
  font-size: 11px;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.mode-bar {
  display: flex;
  align-items: center;
  gap: var(--s3);
  margin: var(--s5) 0 var(--s4);
}
.mode-tabs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
}
.mode-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 14px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition:
    background-color var(--dur) var(--ease),
    color var(--dur) var(--ease);
}
.mode-tab:hover {
  background: var(--panel-soft);
  color: var(--t1);
}
.mode-tab.on {
  background: var(--pri);
  color: #fff;
}
.mode-tab em {
  display: inline-grid;
  place-items: center;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--panel-sunken);
  color: var(--t2);
  font-style: normal;
  font-size: 11px;
  line-height: 1;
}
.mode-tab.on em {
  background: rgba(255, 255, 255, 0.22);
  color: #fff;
}
.reset-btn {
  margin-left: auto;
  font-size: 12.5px;
}

.study-grid {
  display: grid;
  grid-template-columns: 268px minmax(0, 1fr);
  gap: var(--s5);
  align-items: start;
}
.panel {
  border: 1px solid var(--bd);
  border-radius: var(--r-lg);
  background: var(--panel);
}
.chapter-panel {
  position: sticky;
  top: calc(var(--top-h) + 16px);
  overflow: hidden;
}
.panel-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s2);
  padding: var(--s4) var(--s4) var(--s3);
  border-bottom: 1px solid var(--bd-soft);
}
.panel-head h2 {
  margin: 0;
  font-size: 14px;
}
.panel-head p {
  margin: 3px 0 0;
  overflow: hidden;
  color: var(--t3);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.panel-count {
  color: var(--t3);
  font-size: 12px;
  white-space: nowrap;
}
.chapter-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-height: 620px;
  padding: var(--s2);
  overflow-y: auto;
}
.chapter-item {
  display: block;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t2);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition: background-color var(--dur) var(--ease);
}
.chapter-item:hover {
  background: var(--panel-soft);
}
.chapter-item.on {
  background: var(--pri-soft);
  color: var(--pri-ink);
}
.chapter-item__main {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--s2);
}
.chapter-item__main b {
  overflow: hidden;
  font-size: 13px;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.chapter-item.on .chapter-item__main b {
  font-weight: 600;
}
.chapter-item__main em {
  color: var(--t3);
  font-style: normal;
  font-size: 11px;
  white-space: nowrap;
}
.chapter-item.on .chapter-item__main em {
  color: var(--pri-ink);
}
.chapter-progress {
  display: block;
  height: 3px;
  margin-top: 6px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--panel-sunken);
}
.chapter-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--pri);
  opacity: 0.55;
  transition: width var(--dur) var(--ease);
}
.chapter-item.on .chapter-progress {
  background: var(--pri-soft-2);
}
.chapter-item.on .chapter-progress i {
  opacity: 1;
}

.quiz-panel {
  min-height: 520px;
  padding: var(--s5) var(--s6) var(--s5);
}
.quiz-meta {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: var(--s2);
}
.quiz-index {
  margin-right: 2px;
  color: var(--t2);
  font-size: 13px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.pill {
  display: inline-flex;
  align-items: center;
  height: 24px;
  padding: 0 9px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel-soft);
  color: var(--t2);
  font-size: 12px;
  white-space: nowrap;
}
.pill--primary {
  border-color: var(--pri-line);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-weight: 600;
}
.fav-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 30px;
  padding: 0 10px;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--t2);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    color var(--dur) var(--ease),
    background-color var(--dur) var(--ease);
}
.fav-btn:hover {
  border-color: var(--bd-strong);
  color: var(--t1);
}
.fav-btn.on {
  border-color: var(--amb-line);
  background: var(--amb-bg);
  color: var(--amb);
}
.quiz-progress {
  height: 4px;
  margin: var(--s4) 0 var(--s5);
  overflow: hidden;
  border-radius: 999px;
  background: var(--panel-sunken);
}
.quiz-progress span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--pri), #8686ff);
  transition: width var(--dur) var(--ease);
}

.question-card {
  min-height: 300px;
}
.stem {
  color: var(--t1);
  font-size: 17px;
  font-weight: 600;
  line-height: 1.85;
  letter-spacing: -0.005em;
}
.blank-chip {
  display: inline-grid;
  place-items: center;
  min-width: 30px;
  height: 24px;
  margin: 0 4px;
  padding: 0 7px;
  border: 1px solid var(--pri-line);
  border-radius: var(--r-xs);
  background: var(--pri-soft);
  color: var(--pri-ink);
  font-size: 12px;
  font-weight: 600;
  line-height: 1;
  vertical-align: baseline;
}

.options {
  display: flex;
  flex-direction: column;
  gap: var(--s3);
  margin-top: var(--s5);
}
.option {
  display: flex;
  align-items: center;
  gap: var(--s3);
  width: 100%;
  min-height: 52px;
  padding: 10px 14px;
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
  background: var(--panel);
  color: var(--t1);
  font: inherit;
  text-align: left;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease),
    box-shadow var(--dur) var(--ease);
}
.option:hover:not(:disabled) {
  border-color: var(--pri-line);
  background: var(--panel-soft);
}
.option:disabled {
  cursor: default;
}
.option__letter {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border: 1px solid var(--bd);
  border-radius: 50%;
  background: var(--panel-soft);
  color: var(--t2);
  font-size: 13px;
  font-weight: 600;
}
.option__text {
  flex: 1;
  min-width: 0;
  font-size: 14.5px;
  line-height: 1.6;
}
.option__mark {
  flex: 0 0 auto;
  font-size: 16px;
  font-weight: 700;
}
.option.is-selected {
  border-color: var(--pri);
  background: var(--pri-soft);
  box-shadow: 0 0 0 2px var(--pri-soft);
}
.option.is-selected .option__letter {
  border-color: var(--pri);
  background: var(--pri);
  color: #fff;
}
.option.is-correct {
  border-color: var(--grn-line);
  background: var(--grn-bg);
  color: var(--t1);
}
.option.is-correct .option__letter {
  border-color: var(--grn);
  background: var(--grn);
  color: #fff;
}
.option.is-correct .option__mark {
  color: var(--grn);
}
.option.is-wrong {
  border-color: var(--red-line);
  background: var(--red-bg);
}
.option.is-wrong .option__letter {
  border-color: var(--red);
  background: var(--red);
  color: #fff;
}
.option.is-wrong .option__mark {
  color: var(--red);
}

.fill-area {
  margin-top: var(--s5);
}
.fill-hint {
  margin: 0 0 var(--s3);
  color: var(--t3);
  font-size: 12.5px;
}
.fill-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--s3) var(--s4);
}
.fill-grid--single {
  grid-template-columns: minmax(0, 420px);
}
.fill-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.fill-item > span {
  color: var(--t2);
  font-size: 12.5px;
  font-weight: 500;
}
.fill-item .input {
  height: 40px;
}
.fill-item .input.is-correct {
  border-color: var(--grn-line);
  background: var(--grn-bg);
}
.fill-item .input.is-wrong {
  border-color: var(--red-line);
  background: var(--red-bg);
}

.validation {
  margin: var(--s4) 0 0;
  color: var(--red);
  font-size: 13px;
}

.feedback {
  margin-top: var(--s5);
  padding: var(--s4);
  border: 1px solid var(--bd);
  border-radius: var(--r-md);
}
.feedback--ok {
  border-color: var(--grn-line);
  background: var(--grn-bg);
}
.feedback--bad {
  border-color: var(--red-line);
  background: var(--red-bg);
}
.feedback__head {
  display: flex;
  align-items: flex-start;
  gap: var(--s3);
}
.feedback__icon {
  display: grid;
  place-items: center;
  flex: 0 0 auto;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: #fff;
  font-size: 14px;
  font-weight: 700;
}
.feedback--ok .feedback__icon {
  background: var(--grn);
}
.feedback--bad .feedback__icon {
  background: var(--red);
}
.feedback__head strong {
  display: block;
  color: var(--t1);
  font-size: 14px;
}
.feedback__head p {
  margin: 3px 0 0;
  color: var(--t2);
  font-size: 12.5px;
}
.feedback__answer {
  margin-top: var(--s3);
  padding-top: var(--s3);
  border-top: 1px solid rgba(11, 11, 15, 0.08);
  color: var(--t2);
  font-size: 13px;
  line-height: 1.7;
}
.feedback__answer b {
  color: var(--t1);
  font-weight: 600;
}
.feedback__answer--fill > div + div {
  margin-top: 3px;
}
.feedback__answer em {
  margin-left: 8px;
  color: var(--red);
  font-style: normal;
  font-size: 12px;
}

.quiz-actions {
  display: flex;
  align-items: center;
  gap: var(--s2);
  margin-top: var(--s6);
  padding-top: var(--s4);
  border-top: 1px solid var(--bd-soft);
}
.quiz-actions .btn--lg {
  min-width: 124px;
}

.empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 440px;
  padding: var(--s7);
  text-align: center;
}
.empty-icon {
  display: grid;
  place-items: center;
  width: 54px;
  height: 54px;
  margin-bottom: var(--s4);
  border: 1px solid var(--pri-line);
  border-radius: 50%;
  background: var(--pri-soft);
  color: var(--pri);
  font-size: 21px;
  font-weight: 700;
}
.empty-state h2 {
  margin: 0 0 var(--s2);
  font-size: 17px;
}
.empty-state p {
  max-width: 42ch;
  margin: 0 0 var(--s5);
  color: var(--t3);
  font-size: 13px;
  line-height: 1.7;
}

.study-foot {
  margin-top: var(--s6);
  padding-top: var(--s5);
  border-top: 1px solid var(--bd);
  color: var(--t3);
  font-size: 12px;
  text-align: center;
}

.sheet-mask {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  padding: var(--s5);
  background: rgba(11, 11, 15, 0.34);
  backdrop-filter: blur(2px);
}
.sheet {
  display: flex;
  flex-direction: column;
  width: min(720px, 100%);
  max-height: min(78vh, 760px);
  border: 1px solid var(--bd);
  border-radius: var(--r-xl);
  background: var(--panel);
  box-shadow: var(--sh-pop);
}
.sheet__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--s3);
  padding: var(--s5) var(--s6) var(--s4);
  border-bottom: 1px solid var(--bd-soft);
}
.sheet__head h2 {
  margin: 0;
  font-size: 16px;
}
.sheet__head p {
  margin: 4px 0 0;
  color: var(--t3);
  font-size: 12.5px;
}
.sheet__close {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  padding: 0;
  border: 0;
  border-radius: var(--r-sm);
  background: transparent;
  color: var(--t3);
  font-size: 22px;
  line-height: 1;
  cursor: pointer;
}
.sheet__close:hover {
  background: var(--panel-soft);
  color: var(--t1);
}
.sheet__legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--s4);
  padding: var(--s3) var(--s6);
  border-bottom: 1px solid var(--bd-soft);
  color: var(--t3);
  font-size: 12px;
}
.sheet__legend span {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.sheet__legend .dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.sheet__legend .dot--ok {
  background: var(--dot-ok);
}
.sheet__legend .dot--bad {
  background: var(--dot-err);
}
.sheet__legend .dot--todo {
  background: var(--dot-wait);
}
.sheet__legend .dot--current {
  box-shadow: 0 0 0 2px var(--pri-soft-2);
  background: var(--pri);
}
.sheet__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(42px, 1fr));
  gap: var(--s2);
  padding: var(--s4) var(--s6) var(--s6);
  overflow-y: auto;
}
.sheet-item {
  height: 36px;
  padding: 0;
  border: 1px solid var(--bd);
  border-radius: var(--r-sm);
  background: var(--panel);
  color: var(--t2);
  font: inherit;
  font-size: 12.5px;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    border-color var(--dur) var(--ease),
    background-color var(--dur) var(--ease),
    transform var(--dur) var(--ease);
}
.sheet-item:hover {
  border-color: var(--pri-line);
  transform: translateY(-1px);
}
.sheet-item.is-ok {
  border-color: var(--grn-line);
  background: var(--grn-bg);
  color: var(--grn);
}
.sheet-item.is-bad {
  border-color: var(--red-line);
  background: var(--red-bg);
  color: var(--red);
}
.sheet-item.is-current {
  border-color: var(--pri);
  box-shadow: 0 0 0 2px var(--pri-soft);
  color: var(--pri-ink);
  font-weight: 700;
}

@media (max-width: 1180px) {
  .hero {
    flex-direction: column;
    align-items: stretch;
  }
  .stats {
    min-width: 0;
  }
}
@media (max-width: 960px) {
  .study-top {
    padding: 0 var(--s4);
  }
  .study-body {
    padding: var(--s5) var(--s4) 40px;
  }
  .study-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .chapter-panel {
    position: static;
  }
  .chapter-list {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    max-height: 250px;
  }
  .quiz-panel {
    padding: var(--s4);
  }
}
@media (max-width: 680px) {
  .top-sep,
  .top-title,
  .who__name {
    display: none;
  }
  .hero {
    padding: var(--s5);
  }
  .stats {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .mode-bar {
    align-items: flex-start;
    flex-direction: column;
  }
  .mode-tabs {
    width: 100%;
    overflow-x: auto;
  }
  .mode-tab {
    flex: 1 0 auto;
    justify-content: center;
  }
  .reset-btn {
    margin-left: 2px;
  }
  .chapter-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .fill-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .stem {
    font-size: 16px;
  }
}
</style>
