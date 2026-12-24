import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createApiClient, type PracticeExercise, type PracticeSession } from '@vjt/api-client';
import { InterfaceLanguageProvider } from '@vjt/core';

import { flushPressConfig } from '../test/press-config.ts';
import { unrubyfiedKanji } from './test/kanjiCoverage.ts';
import { Practice } from './Practice.tsx';

const SCENES = [
  { id: 'ex-1', prompt: '風が強くて、ドア＿＿＿。', answer: 'が開いた', partner: 'を開けた', cue: 'The door opened', particle: true },
  { id: 'ex-2', prompt: '私は窓を＿＿＿。', answer: '開ける', partner: '開く', cue: 'I open the window', particle: false },
];

function freshRun(): PracticeSession {
  return {
    id: 'practice-1',
    state: 'in_progress',
    targetSize: SCENES.length,
    skipped: 0,
    exercises: SCENES.map((s, i): PracticeExercise => ({
      id: s.id,
      kind: 'verb_pair',
      itemKind: 'vocabulary',
      itemRef: String(i + 1),
      prompt: s.prompt,
      instruction: 'Type the missing verb.',
      cue: s.cue,
      form: i === 0 ? 'plain_past' : 'plain_present',
      blankHasParticle: s.particle,
      attempts: 0,
      answered: false,
    })),
  };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('mobile Practice: Speed-Run', () => {
  let session: PracticeSession;
  let posts: { path: string; body: unknown }[];
  let failRefresh: boolean;
  // The server takes the next answer, but its reply never arrives.
  let loseReply: boolean;
  let failAnswer: boolean;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    session = freshRun();
    posts = [];
    failRefresh = false;
    failAnswer = false;
    loseReply = false;
    fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(input, init);
      const path = new URL(request.url).pathname;
      if (request.method === 'GET') {
        if (failRefresh) throw new Error('offline');
        return json(session);
      }
      const body = (await request.json()) as { exerciseId?: string; text?: string; giveUp?: boolean };
      posts.push({ path, body });
      if (path === '/practice/sessions') {
        session = freshRun();
        return json(session, 201);
      }
      if (failAnswer) {
        failAnswer = false;
        return json({ message: 'practice is having trouble' }, 500);
      }
      const index = SCENES.findIndex((s) => s.id === body.exerciseId);
      const scene = SCENES[index]!;
      const ex = session.exercises[index]!;
      const verdict =
        body.text === scene.answer ? 'correct' : body.text === scene.partner ? 'partner' : 'unrecognised';
      if (verdict === 'unrecognised' && !body.giveUp && ex.attempts === 0) {
        ex.attempts = 1;
        if (loseReply) {
          loseReply = false;
          throw new Error('offline');
        }
        return json({ correct: false, verdict, retry: true, state: session.state });
      }
      Object.assign(ex, {
        answered: true,
        correct: verdict === 'correct',
        verdict,
        givenText: body.text,
        answerText: scene.answer,
        partnerText: scene.partner,
        reason: 'Only one of them fits here.',
        // Both Scenes are from one pair.
        intransitiveWord: '開く',
        transitiveWord: '開ける',
      });
      if (session.exercises.every((e) => e.answered)) {
        session.state = 'complete';
        session.results = {
          total: 2,
          correct: session.exercises.filter((e) => e.correct).length,
          items: [],
        };
      }
      if (loseReply) {
        loseReply = false;
        throw new Error('offline');
      }
      return json({ correct: ex.correct, verdict, retry: false, state: session.state });
    });
  });

  afterEach(() => vi.restoreAllMocks());

  function renderPractice(language: 'en' | 'ja-furigana' = 'en', seed?: number) {
    const client = createApiClient({ baseUrl: 'http://localhost', fetch: fetchMock as unknown as typeof fetch });
    return render(
      <InterfaceLanguageProvider language={language} setLanguage={() => undefined}>
        <Practice client={client} seed={seed} />
      </InterfaceLanguageProvider>,
    );
  }

  const input = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Your answer' });
  const answers = () => posts.filter((p) => p.path.endsWith('/answers'));
  const button = (name: string) => screen.getByRole('button', { name });
  const disabled = (name: string) => button(name).getAttribute('aria-disabled') === 'true';
  const verdict = () => screen.getByRole('status').textContent ?? '';
  const press = async (name: string) => {
    await flushPressConfig();
    fireEvent.click(button(name));
  };
  const start = async () => {
    await press('Speed-Run');
    await waitFor(() => expect(screen.getByText('Exercise 1 of 2')).toBeTruthy());
  };
  const type = (text: string) => fireEvent.change(input(), { target: { value: text } });
  const enter = () => fireEvent.keyDown(input(), { key: 'Enter', keyCode: 13 });
  const settled = () => waitFor(() => expect(document.activeElement).toBe(button('Continue')));
  const next = async () => {
    await press('Continue');
    await waitFor(() => expect(screen.getByText('Exercise 2 of 2')).toBeTruthy());
  };

  it('offers the Speed-Run under the usual session, with its one-line intro', async () => {
    renderPractice();
    expect(button('Start a practice session')).toBeTruthy();
    expect(screen.getByText(/one short scene at a time/)).toBeTruthy();
    await start();
    expect(posts[0]?.body).toEqual({ mode: 'verb_pairs' });
  });

  it('a Story deep link still starts a focus session', async () => {
    renderPractice('en', 7);
    await waitFor(() => expect(posts).toHaveLength(1));
    expect(posts[0]?.body).toEqual({ seed: 7 });
  });

  it('shows a Scene with an empty, focused, plain text box', async () => {
    renderPractice();
    await start();
    expect(screen.getByText('Type the missing verb.')).toBeTruthy();
    expect(screen.getByText('The door opened')).toBeTruthy();
    expect(screen.getByText('plain past')).toBeTruthy();
    expect(screen.getByText('include the particle')).toBeTruthy();
    const box = input();
    await waitFor(() => expect(document.activeElement).toBe(box));
    expect(box.value).toBe('');
    for (const [name, value] of [
      ['autocomplete', 'off'],
      ['autocorrect', 'off'],
      ['autocapitalize', 'none'],
      ['spellcheck', 'false'],
      ['maxlength', '100'],
      ['enterkeyhint', 'send'],
    ] as const) {
      expect(box.getAttribute(name), name).toBe(value);
    }
    expect(disabled('Submit')).toBe(true);
    enter();
    expect(answers()).toHaveLength(0);
    type('　 ');
    expect(disabled('Submit')).toBe(true);
    type('が');
    expect(disabled('Submit')).toBe(false);
  });

  it('sends one answer when the key and the button both fire', async () => {
    renderPractice();
    await start();
    type('が開いた');
    await flushPressConfig();
    enter();
    fireEvent.click(button('Submit'));
    await settled();
    expect(answers()).toHaveLength(1);
  });

  it('a correct answer shows the sentence, then Continue brings an empty, focused box', async () => {
    renderPractice();
    await start();
    type('が開いた');
    enter();
    await settled();
    expect(answers()[0]?.body).toEqual({ exerciseId: 'ex-1', text: 'が開いた' });
    expect(verdict()).toContain('Correct');
    expect(verdict()).toContain('風が強くて、ドアが開いた。');
    expect(verdict()).not.toContain('Only one of them fits here.');
    expect(screen.queryByRole('button', { name: 'Submit' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show answer' })).toBeNull();
    expect(input().readOnly).toBe(true);
    await next();
    expect(input().value).toBe('');
    expect(input().readOnly).toBe(false);
    expect(screen.queryByText('include the particle')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(input()));
  });

  it('the other verb of the pair shows both verbs and the reason', async () => {
    renderPractice();
    await start();
    type('を開けた');
    enter();
    await settled();
    expect(verdict()).toContain('That is the other verb of the pair');
    expect(verdict()).toContain('風が強くて、ドアが開いた。');
    expect(verdict()).toContain('Right verb: が開いた · Other verb: を開けた');
    expect(verdict()).toContain('Only one of them fits here.');
  });

  it('an unrecognised answer keeps the text, selects it and allows one retry', async () => {
    renderPractice();
    await start();
    type('がひらいつ');
    const selection = vi.fn();
    Object.assign(input(), { setSelection: selection });
    enter();
    await waitFor(() => expect(verdict()).toContain('Check the form or spelling'));
    expect(input().value).toBe('がひらいつ');
    expect(document.activeElement).toBe(input());
    expect(selection).toHaveBeenCalledWith(0, 'がひらいつ'.length);
    expect(screen.queryByRole('button', { name: 'Continue' })).toBeNull();
    type('が開いた');
    await flushPressConfig();
    enter();
    await settled();
    expect(verdict()).toContain('Correct');
    expect(answers()).toHaveLength(2);
  });

  it('a second unrecognised answer is a final miss', async () => {
    renderPractice();
    await start();
    type('あ');
    enter();
    await waitFor(() => expect(verdict()).toContain('Check the form or spelling'));
    await flushPressConfig();
    enter();
    await settled();
    expect(verdict()).toContain('Not quite. Correct answer: が開いた');
    expect(verdict()).toContain('Only one of them fits here.');
  });

  it('Show answer reveals the answer and the reason', async () => {
    renderPractice();
    await start();
    await press('Show answer');
    await settled();
    expect(answers()[0]?.body).toEqual({ exerciseId: 'ex-1', giveUp: true });
    expect(verdict()).toContain('Correct answer: が開いた');
    expect(verdict()).not.toContain('Not quite');
    expect(verdict()).toContain('Only one of them fits here.');
  });

  it('a failed answer POST is re-sent by Retry', async () => {
    renderPractice();
    await start();
    failAnswer = true;
    type('が開いた');
    enter();
    await waitFor(() => expect(screen.getByText('practice is having trouble')).toBeTruthy());
    expect(input().value).toBe('が開いた');
    await press('Retry');
    await settled();
    expect(answers()).toHaveLength(2);
    expect(answers()[1]?.body).toEqual({ exerciseId: 'ex-1', text: 'が開いた' });
  });

  it('after a failed refetch Retry only refreshes, so the free retry is kept', async () => {
    renderPractice();
    await start();
    failRefresh = true;
    type('あ');
    enter();
    await waitFor(() => expect(button('Retry')).toBeTruthy());
    expect(verdict()).toContain('Check the form or spelling');
    failRefresh = false;
    await press('Retry');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expect(answers()).toHaveLength(1);
  });

  it('a failed refetch keeps the verdict, and Continue retries the GET first', async () => {
    renderPractice();
    await start();
    failRefresh = true;
    type('を開けた');
    enter();
    await settled();
    expect(verdict()).toContain('That is the other verb of the pair');
    expect(verdict()).not.toContain('Only one of them fits here.');
    await press('Continue');
    expect(screen.getByText('Exercise 1 of 2')).toBeTruthy();
    failRefresh = false;
    await next();
    expect(answers()).toHaveLength(1);
  });

  it('shows the results after the last Scene and Go again starts another run', async () => {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    renderPractice();
    await start();
    type('が開いた');
    enter();
    await settled();
    await next();
    now = 65_000;
    type('開く');
    await flushPressConfig();
    enter();
    await settled();
    // The last verdict stays up until Continue.
    expect(screen.queryByText('Speed-Run complete')).toBeNull();
    await press('Continue');

    expect(await screen.findByRole('heading', { name: 'Speed-Run complete' })).toBeTruthy();
    expect(screen.getByText('1 of 2 correct')).toBeTruthy();
    expect(screen.getByText('Time: 1:05')).toBeTruthy();
    expect(screen.getByText('Longest streak: 1')).toBeTruthy();
    expect(screen.getByText('Missed Verb Pairs')).toBeTruthy();
    expect(screen.getByText('開く / 開ける')).toBeTruthy();
    expect(screen.queryByText('私は窓を開ける。')).toBeNull();

    await press('Go again');
    await waitFor(() => expect(screen.getByText('Exercise 1 of 2')).toBeTruthy());
    expect(posts.at(-1)?.body).toEqual({ mode: 'verb_pairs' });
  });

  it('Retry after a lost reply does not use up the free retry', async () => {
    renderPractice();
    await start();
    loseReply = true;
    type('あ');
    enter();
    await waitFor(() => expect(button('Retry')).toBeTruthy());
    await press('Retry');
    await waitFor(() => expect(verdict()).toContain('Check the form or spelling'));
    expect(answers()).toHaveLength(1);
  });

  it('Retry after a lost reply shows the finished Scene', async () => {
    renderPractice();
    await start();
    loseReply = true;
    type('が開いた');
    enter();
    await waitFor(() => expect(button('Retry')).toBeTruthy());
    await press('Retry');
    await settled();
    expect(verdict()).toContain('Correct');
    expect(answers()).toHaveLength(1);
  });

  it('lists a pair missed twice once', async () => {
    renderPractice();
    await start();
    for (const position of [1, 2]) {
      await waitFor(() => expect(screen.getByText(`Exercise ${position} of 2`)).toBeTruthy());
      await press('Show answer');
      await settled();
      await press('Continue');
    }
    await screen.findByRole('heading', { name: 'Speed-Run complete' });
    expect(screen.getAllByText('開く / 開ける')).toHaveLength(1);
  });

  it('in ja-furigana translates the chrome, leaving cue and reason in English', async () => {
    renderPractice('ja-furigana');
    await press('スピードラン');
    await waitFor(() => expect(screen.getByText('The door opened')).toBeTruthy());
    expect(unrubyfiedKanji(document.body, ['practice-prompt'])).toEqual([]);
    await press('答えを見る');
    await waitFor(() => expect(screen.getByText('Only one of them fits here.')).toBeTruthy());
    // The answer quoted inside a chrome line is learning content too.
    const offenders = unrubyfiedKanji(document.body, ['practice-prompt', 'scene-japanese']);
    expect(offenders.filter((text) => !SCENES[0]!.answer.includes(text))).toEqual([]);
  });
});
