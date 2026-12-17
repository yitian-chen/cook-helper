import React, {useEffect, useState, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import CookingFlow, {type CookingTimeline} from './CookingFlow';
import MealInput from './MealInput';
import {connectGpioButtons} from './gpio-buttons';
import IngredientCamera from './IngredientCamera';
import TutorialDialog, {type Tutorial} from './TutorialDialog';
import MealReports, {type Nutrition, type Shopping} from './MealReports';
import WorkspaceIcon from './WorkspaceIcon';
import {ButtonGuide, CloseButton, Counter} from './Controls';
import {speakText, stopSpeech} from './speech-output';
import './style.css';

type Pref = {
  version: number;
  allergens: string[];
  excluded_ingredient_ids: string[];
  dietary_rules: string[];
  servings: number;
};
type Ingredient = {ingredient_id: string; name: string; amount: number | null; unit: string};
type Dish = {id: string; name: string; course: string; portions: number; ingredients: Ingredient[]};
type Kitchen = {
  cooks: number;
  burner: number;
  wok: number;
  pot: number;
  steamer: number;
  rice_cooker: number;
  oven: number;
};
type Message = {role: 'user' | 'assistant'; content: string; image?: string};
type Session = {id: string; title: string};
const currentRun = (id: string) => api<Run>('/v2/current?session_id=' + encodeURIComponent(id));
type Quantity = {name: string; unit: string; amount: number};
type Alternative = {
  id: string;
  name: string;
  reason: string;
  minutes: number;
  added: Quantity[];
  saved: Quantity[];
  needs_shopping: boolean;
  equipment: string[];
};
type CandidateRequest = {
  mode: 'replace' | 'add';
  dish_id: string | null;
  ingredient_id?: string | null;
  exclude_ingredients?: string[];
  avoid_equipment?: string[];
  quick?: boolean;
};
type Preview = {
  mode: 'replace' | 'add';
  dish_id: string | null;
  request?: CandidateRequest;
  options: Alternative[];
  source?: 'agent' | 'direct';
};
type Run = {
  items: Ingredient[];
  extra_foods: string[];
  questions: string[];
  question_options?: Record<string, string[]>;
  shopping?: Shopping | null;
  nutrition?: Nutrition | null;
  swap_preview?: Preview | null;
  undo_swap?: {menu: {dishes: Dish[]}; operation?: 'replace' | 'add' | 'remove'} | null;
  session_id: string;
  revision: number;
  preferences_version: number;
  messages: Message[];
  confirmed?: boolean;
  ready: boolean;
  menu: {version: number; people: number; dishes: Dish[]} | null;
  timeline: CookingTimeline | null;
  kitchen?: Kitchen | null;
};
async function api<T>(path: string, body?: unknown, method?: string): Promise<T> {
  const res = await fetch('/api' + path, {
    method: method ?? (body ? 'POST' : 'GET'),
    headers: body instanceof FormData ? {} : {'Content-Type': 'application/json'},
    body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(typeof data.detail === 'string' ? data.detail : '输入无效，请检查后重试');
  return data;
}
type ToolProgress = {id: string; name: string; status: 'running' | 'completed' | 'failed'};
type AgentEvent = ({type: 'tool'} & ToolProgress) | {type: 'result'; result: Run} | {type: 'error'; detail: string};

const toolLabels: Record<string, string> = {
  recognize_ingredients: '识别食材',
  write_inventory: '更新食材库存',
  compose_menu: '搭配整餐',
  replace_dish: '比较替代菜',
  recommend_dishes: '推荐候选菜',
  add_dish: '增加菜品',
  remove_dish: '删除菜品',
  choose_dish: '更新餐单',
  undo_swap: '撤销餐单修改',
  confirm_menu: '确定餐单',
  confirm_ready: '确认备餐',
  generate_timeline: '编排烹饪流程',
  generate_shopping_list: '生成待买清单',
  analyze_nutrition: '估算营养',
};
const toolStatus = {running: '执行中', completed: '已完成', failed: '失败'};

async function agentRequest(path: string, body: object, onTool: (tool: ToolProgress) => void): Promise<Run> {
  const response = await fetch('/api' + path, {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Accept: 'application/x-ndjson'},
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json();
    throw new Error(typeof error.detail === 'string' ? error.detail : '请求失败，请重试');
  }
  if (!response.body) throw new Error('未收到助手的响应');
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = '';
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) break;
      pending += value;
      const lines = pending.split('\n');
      pending = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const event: AgentEvent = JSON.parse(line);
        if (event.type === 'tool') onTool(event);
        if (event.type === 'error') throw new Error(event.detail);
        if (event.type === 'result') return event.result;
      }
    }
    throw new Error('助手连接已中断，请重试');
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

const allergyLabels: Record<string, string> = {
  egg: '蛋类',
  soy: '大豆',
  wheat: '小麦',
  milk: '乳制品',
  peanut: '花生',
  fish: '鱼类',
  shellfish: '甲壳贝类',
  sesame: '芝麻',
};
const roles: Record<string, string> = {main: '主菜', side: '配菜', soup: '汤', staple: '主食'};
const kitchenLabels: Record<keyof Kitchen, string> = {
  cooks: '下厨人数',
  burner: '灶眼',
  wok: '炒锅',
  pot: '汤锅',
  steamer: '蒸锅',
  rice_cooker: '电饭锅',
  oven: '烤箱',
};
const initialKitchen: Kitchen = {cooks: 1, burner: 1, wok: 1, pot: 1, steamer: 0, rice_cooker: 1, oven: 0};

const stages = ['添加食材', '挑选菜谱', '准备食材', '开始烹饪'] as const;
const desktop = new URLSearchParams(location.search).get('desktop') === '1';
type Stage = 0 | 1 | 2 | 3;
const stageFor = (run: Run | null): Stage => (run?.ready ? 3 : run?.confirmed ? 2 : run?.menu ? 1 : 0);
function App() {
  useEffect(connectGpioButtons, []);
  const settings = useRef<HTMLDialogElement>(null);
  const guide = useRef<HTMLDialogElement>(null);
  const [foodSearch, setFoodSearch] = useState('');
  const sessionDrawer = useRef<HTMLDialogElement>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [tutorials, setTutorials] = useState<Record<string, Tutorial>>({});
  const [openTutorial, setOpenTutorial] = useState<Tutorial | null>(null);
  const [catalog, setCatalog] = useState<Record<string, {name: string}>>({});
  const [prefs, setPrefs] = useState<Pref | null>(null),
    [saved, setSaved] = useState<Pref | null>(null);
  const [draft, setDraft] = useState('');
  const [stageOverride, setStageOverride] = useState<Stage | null>(null);
  const [notice, setNotice] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null),
    [run, setRun] = useState<Run | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null),
    candidatePanel = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState<ToolProgress[] | null>(null);
  const dialog = useRef<HTMLDialogElement>(null),
    main = useRef<HTMLElement>(null);
  const kitchenDialog = useRef<HTMLDialogElement>(null);
  const [equipment, setEquipment] = useState<Kitchen>(initialKitchen);
  const [storedKitchen, setStoredKitchen] = useState<Kitchen | null>(null);
  const lastSpoken = useRef('');
  function announce(text: string) {
    const value = text.trim().replace(/[*#`_]/g, '');
    if (!value || value === lastSpoken.current) return;
    lastSpoken.current = value;
    void speakText(value.slice(0, 500), `v2-${run?.session_id ?? 'session'}-${Date.now()}`).catch(() => {});
  }
  function announceAttention(next: Run) {
    if (next.questions.length) {
      announce(next.questions.join('。'));
      return;
    }
    const content = next.messages.at(-1)?.content ?? '';
    if (/过敏|未收录|无法|失败|不确定|没有听清|请(?:选择|确认|说明|填写|先)|[？?]\s*$/.test(content)) announce(content);
  }
  function applyState(next: Run) {
    setPreview(next.swap_preview ? {...next.swap_preview, source: 'agent'} : null);
    setRun(next);
  }
  function openKitchen() {
    settings.current?.close();
    setEquipment(storedKitchen ?? initialKitchen);
    kitchenDialog.current?.showModal();
  }
  function openPreferences() {
    settings.current?.close();
    setPrefs(saved);
    setFoodSearch('');
    dialog.current?.showModal();
  }
  const dirty = JSON.stringify(prefs) !== JSON.stringify(saved);
  const activeStage = stageFor(run);
  const stage = Math.min(stageOverride ?? activeStage, activeStage) as Stage;
  const working = busy;
  async function loadSession(id: string) {
    const [state, p] = await Promise.all([currentRun(id), api<Pref>('/preferences')]);
    setSaved(p);
    setPrefs(p);
    setStoredKitchen(state.kitchen ?? null);
    applyState(state);
    localStorage.setItem('cook-helper.session', id);
    setDraft('');
    setFile(null);
    setProgress(null);
    setStageOverride(null);
    setNotice('');
  }
  useEffect(() => {
    async function initialize() {
      const [c, entries] = await Promise.all([api<typeof catalog>('/ingredients'), api<Session[]>('/v2/sessions')]);
      setCatalog(c);
      setSessions(entries);
      const last = localStorage.getItem('cook-helper.session');
      await loadSession(entries.find((entry) => entry.id === last)?.id ?? entries[0].id);
    }
    initialize().catch((e) => setError(e.message));
    api<Record<string, Tutorial>>('/tutorials')
      .then(setTutorials)
      .catch(() => {
        // Recipes and cooking still work if the optional video catalog is unavailable.
      });
  }, []);
  async function switchSession(id?: string) {
    if (id && id === run?.session_id) {
      sessionDrawer.current?.close();
      return;
    }
    await action(async () => {
      if (!id) {
        const entry = await api<Session>('/v2/sessions', {}, 'POST');
        setSessions((entries) => [entry, ...entries]);
        id = entry.id;
      }
      await loadSession(id);
      sessionDrawer.current?.close();
    });
  }
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [stage, run?.session_id, run?.questions?.length, notice]);
  useEffect(() => {
    if (preview) candidatePanel.current?.scrollIntoView({block: 'nearest'});
  }, [preview]);
  async function action(fn: () => Promise<void>) {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      const message = (e as Error).message;
      setError(message);
      announce(message);
      try {
        const [state, p] = await Promise.all([currentRun(run!.session_id), api<Pref>('/preferences')]);
        applyState(state);
        setStoredKitchen(state.kitchen ?? null);
        setSaved(p);
        setPrefs(p);
      } catch {
        /* keep the original error */
      }
    } finally {
      setBusy(false);
    }
  }
  async function askAgent(path: string, body: object) {
    setProgress([]);
    try {
      return await agentRequest(path, {...body, session_id: run!.session_id}, (event) =>
        setProgress((current) => {
          const tools = current ?? [];
          return tools.some((tool) => tool.id === event.id)
            ? tools.map((tool) => (tool.id === event.id ? event : tool))
            : [...tools, event];
        })
      );
    } finally {
      setProgress(
        (current) => current?.map((tool) => (tool.status === 'running' ? {...tool, status: 'failed'} : tool)) ?? null
      );
    }
  }
  async function save() {
    if (!prefs) return;
    const {version, ...body} = prefs;
    const updated = await api<Pref>('/preferences', body, 'PUT');
    setSaved(updated);
    setPrefs(updated);
    setStageOverride(null);
    const next = await currentRun(run!.session_id);
    applyState(next);
    dialog.current?.close();
    if (run?.menu)
      applyState(
        await askAgent('/v2/turn', {action: 'replan', revision: next.revision, preferences_version: updated.version})
      );
  }
  const change = (patch: Partial<Pref>) => {
    if (prefs) setPrefs({...prefs, ...patch});
  };
  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
  async function send(photo: File | null = file) {
    if (working || (!draft.trim() && !photo) || !saved || !run) return;
    await action(async () => {
      const content = draft.trim();
      let image_id: string | undefined;
      if (photo) {
        const form = new FormData();
        form.append('file', photo);
        image_id = (await api<{image_id: string}>('/images', form)).image_id;
      }
      const next = await askAgent('/v2/turn', {
        revision: run?.revision ?? 0,
        image_id,
        text: content,
        preferences_version: saved.version,
      });
      setDraft('');
      setFile(null);
      setStageOverride(next.swap_preview ? 1 : null);
      applyState(next);
      announceAttention(next);
      const inventoryChanged =
        JSON.stringify([next.items, next.extra_foods]) !== JSON.stringify([run?.items, run?.extra_foods]);
      if (
        !next.questions?.length &&
        stageFor(next) === activeStage &&
        !image_id &&
        !inventoryChanged &&
        next.menu?.version === run?.menu?.version &&
        next.timeline?.id === run?.timeline?.id &&
        !next.swap_preview
      ) {
        setNotice(next.messages.at(-1)?.content ?? '');
      }
      if (next.ready && !next.timeline && !storedKitchen) openKitchen();
    });
  }
  function version() {
    return {session_id: run!.session_id, revision: run!.revision, preferences_version: run!.preferences_version};
  }
  async function clarifyFood(question: string, choice: string | null) {
    if (!run || working) return;
    await action(async () => {
      const next = await askAgent('/v2/turn', {...version(), action: 'clarify', question, choice});
      applyState(next);
      announceAttention(next);
      if (!next.questions.length) setStageOverride(null);
    });
  }
  async function openCandidates(mode: 'replace' | 'add', dish?: Dish, refresh = false) {
    if (!refresh && preview?.mode === mode && preview?.dish_id === (dish?.id ?? null)) {
      setPreview(null);
      return;
    }
    await action(async () => {
      const previous = preview?.mode === mode && preview?.dish_id === (dish?.id ?? null) ? preview : null;
      const request = previous?.request;
      const options = await api<Preview>('/v2/candidates', {
        ...version(),
        mode,
        dish_id: dish?.id,
        ingredient_id: request?.ingredient_id,
        exclude_ingredients: request?.exclude_ingredients ?? [],
        avoid_equipment: request?.avoid_equipment ?? [],
        quick: request?.quick ?? false,
        exclude_ids: refresh ? previous?.options.map((option) => option.id) ?? [] : [],
      });
      setPreview({...options, source: 'direct'});
    });
  }
  async function menuAction(
    kind: 'replace' | 'choose' | 'choose_add' | 'remove' | 'undo' | 'confirm' | 'ready' | 'schedule',
    dish?: Dish,
    target?: Alternative
  ) {
    if (!run) return;
    await action(async () => {
      const next = await askAgent('/v2/turn', {
        ...version(),
        action: kind,
        dish_id: dish?.id,
        target_id: target?.id,
      });
      applyState(next);
      if (kind === 'confirm' || kind === 'ready' || kind === 'schedule') setStageOverride(null);
      if (kind === 'ready' && next.ready && !next.timeline && !storedKitchen) openKitchen();
    });
  }
  const quantities = (rows: Quantity[]) => rows.map((q) => q.name).join('、');
  async function saveKitchen() {
    if (!run) return;
    await action(async () => {
      const next = await api<Run>(
        '/v2/kitchen',
        {
          session_id: run.session_id,
          kitchen: equipment,
          revision: run.revision,
          preferences_version: run.preferences_version,
        },
        'PUT'
      );
      setStoredKitchen(equipment);
      applyState(next);
      kitchenDialog.current?.close();
      if (next.ready) {
        applyState(
          await askAgent('/v2/turn', {
            action: 'schedule',
            revision: next.revision,
            preferences_version: next.preferences_version,
          })
        );
        setStageOverride(null);
      }
    });
  }
  async function mark(stepIds: string[], done: boolean) {
    if (!run?.timeline) return;
    const body = {
      session_id: run.session_id,
      timeline_id: run.timeline.id,
      step_ids: stepIds,
      done,
      revision: run.revision,
      preferences_version: run.preferences_version,
    };
    await action(async () => applyState(await api<Run>('/v2/progress', body, 'PUT')));
  }
  function tutorialButton(id: string, name: string, showName = false) {
    const tutorial = Object.hasOwn(tutorials, id) ? tutorials[id] : undefined;
    if (!tutorial) return null;
    return (
      <button
        key={id}
        type="button"
        className="tutorial-button"
        aria-label={`观看${name}视频教程`}
        aria-haspopup="dialog"
        onClick={() => setOpenTutorial(tutorial)}
      >
        <WorkspaceIcon name="play" />
        {showName ? name : '视频教程'}
      </button>
    );
  }
  const cookingTutorials = run?.menu?.dishes.filter((dish) => Object.hasOwn(tutorials, dish.id)) ?? [];
  const needsClarification = !!run?.questions?.length;
  const latestResponse = run?.messages.at(-1)?.content;
  const ingredients = [
    ...new Set([
      ...(run?.items ?? [])
        .filter((item) => item.amount !== 0)
        .map((item) => catalog[item.ingredient_id]?.name ?? item.ingredient_id),
      ...(run?.extra_foods ?? []),
    ]),
  ];
  const home = stage === 0 && !needsClarification && !ingredients.length && !notice;
  const controlsDisabled = working || !run || !saved;
  return (
    <div className={home ? 'workspace home' : 'workspace'} data-stage={stage}>
      <header className="app-header">
        <div className="brand">
          <img src="/app-icon.svg" alt="" width="54" height="54" />
          <strong>灶边</strong>
        </div>
        <nav aria-label="餐单和设置">
          <button
            className="header-action"
            aria-label="历史餐单"
            disabled={working}
            onClick={() => sessionDrawer.current?.showModal()}
          >
            <WorkspaceIcon name="history" />
            <span>历史餐单</span>
          </button>
          <button className="header-action" aria-label="设置" onClick={() => settings.current?.showModal()}>
            <WorkspaceIcon name="gear" />
            <span>设置</span>
          </button>
          <button className="new-session" disabled={controlsDisabled} onClick={() => switchSession()}>
            <WorkspaceIcon name="plus" />
            新一餐
          </button>
        </nav>
      </header>
      <nav className="stage-nav" aria-label="做饭进度">
        <ol>
          {stages.map((title, index) => (
            <li key={title}>
              <button
                className={index === stage ? 'viewing' : index <= activeStage ? 'available' : ''}
                aria-current={index === stage ? 'step' : undefined}
                disabled={working || index > activeStage}
                onClick={() => setStageOverride(index as Stage)}
              >
                <span className="stage-dot">
                  {index < activeStage && index !== stage ? <WorkspaceIcon name="check" /> : index + 1}
                </span>
                <strong>{title}</strong>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <main ref={main} aria-label="当前烹饪步骤">
        <div className="stage-content">
          {stage !== 0 && (
            <div className="stage-heading">
              <h1>{stage === 1 ? '为你搭配的餐单' : stage === 3 ? '烹饪流程' : '准备食材'}</h1>
              {stage === 1 && run?.menu && (
                <button className="people" onClick={openPreferences} disabled={controlsDisabled}>
                  <WorkspaceIcon name="users" />
                  {run.menu.people} 人用餐
                  <WorkspaceIcon name="chevron" />
                </button>
              )}
              {stage === 3 && cookingTutorials.length > 0 && (
                <section className="cooking-tutorials" aria-labelledby="cooking-tutorials-title">
                  <h2 id="cooking-tutorials-title">视频教程</h2>
                  <div className="recipe-actions">
                    {cookingTutorials.map((dish) => tutorialButton(dish.id, dish.name, true))}
                  </div>
                </section>
              )}
            </div>
          )}
          {needsClarification && (
            <section className="surface action-notice" role="status">
              <h2>请确认这些食材</h2>
              <ul className="ingredient-questions">
                {run.questions.map((question) => {
                  const options = run.question_options?.[question] ?? [];
                  return (
                    <li key={question}>
                      <p>{question}</p>
                      <div className="recipe-actions">
                        {options.map((option) => (
                          <button
                            type="button"
                            key={option}
                            disabled={busy}
                            onClick={() => clarifyFood(question, option)}
                          >
                            {option}
                          </button>
                        ))}
                        {question !== '手边有哪些可以用的食材？' && (
                          <button type="button" disabled={busy} onClick={() => clarifyFood(question, null)}>
                            跳过这项
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
              <p className="hint">也可以在下方输入食材名称。</p>
            </section>
          )}
          {notice && (
            <section className="surface action-notice" aria-label="本次结果">
              <Markdown remarkPlugins={[remarkGfm]} components={{img: () => null}}>
                {notice}
              </Markdown>
            </section>
          )}
          {home && (
            <section className="welcome">
              <div className="welcome-copy">
                <h1>
                  今天<span>吃什么</span>？
                </h1>
                <p>拍下手边的食材，我来搭配一餐。</p>
                <button className="primary capture" disabled={controlsDisabled} onClick={() => setCameraOpen(true)}>
                  <WorkspaceIcon name="camera" />
                  拍照识别
                </button>
              </div>
              <div className="chef-art">
                <img src="/tomato-chef.png" alt="" fetchPriority="high" />
              </div>
            </section>
          )}
          {stage === 0 && !home && (
            <section className="surface inventory-card">
              <div className="inventory-head">
                <h2>{ingredients.length ? '已记录的食材' : '添加食材'}</h2>
                <button onClick={() => setCameraOpen(true)} disabled={controlsDisabled}>
                  <WorkspaceIcon name="camera" />
                  补拍食材
                </button>
              </div>
              {!!ingredients.length && (
                <ul>
                  {ingredients.map((name) => (
                    <li key={name}>{name}</li>
                  ))}
                </ul>
              )}
              {run?.menu && !needsClarification && (
                <button className="primary" disabled={working} onClick={() => setStageOverride(1)}>
                  查看菜谱 <WorkspaceIcon name="arrow" />
                </button>
              )}
            </section>
          )}
          {stage === 1 && run?.menu && (
            <section className="menu-panel" aria-label="当前餐单">
              <div className="dish-grid">
                {run.menu.dishes.map((d) => (
                  <article className="recipe-card" key={d.id}>
                    <div className="dish-heading">
                      <span className={'course ' + d.course}>{roles[d.course] ?? d.course}</span>
                      <small>{d.portions} 份</small>
                    </div>
                    <h3>{d.name}</h3>
                    <p className="dish-ingredients">
                      {d.ingredients
                        .filter((item) => !['cooking_oil', 'salt', 'soy_sauce'].includes(item.ingredient_id))
                        .slice(0, 4)
                        .map((item) => item.name ?? catalog[item.ingredient_id]?.name)
                        .filter(Boolean)
                        .join('、')}
                    </p>
                    <div className="recipe-actions">
                      {tutorialButton(d.id, d.name)}
                      <button
                        disabled={busy}
                        aria-expanded={preview?.mode === 'replace' && preview?.dish_id === d.id}
                        onClick={() => openCandidates('replace', d)}
                      >
                        <WorkspaceIcon name="swap" />
                        {preview?.mode === 'replace' && preview?.dish_id === d.id ? '收起候选' : '换这道'}
                      </button>
                      <button
                        disabled={busy || run.menu!.dishes.length <= 1}
                        aria-label={'删除' + d.name}
                        onClick={() => menuAction('remove', d)}
                      >
                        <WorkspaceIcon name="minus" />
                        删除
                      </button>
                    </div>
                  </article>
                ))}
                <button className="recipe-card add-dish-card" disabled={busy} onClick={() => openCandidates('add')}>
                  <WorkspaceIcon name="plus" />
                  添加一道菜
                </button>
              </div>
              {preview && (
                <div className="swap-panel" ref={candidatePanel} aria-label="候选菜">
                  <div className="candidate-heading">
                    <h4>{preview.mode === 'add' ? '挑一道要添加的菜' : '挑一道替代菜'}</h4>
                    <button disabled={busy} onClick={() => openCandidates(
                      preview.mode,
                      run.menu!.dishes.find((dish) => dish.id === preview.dish_id),
                      true,
                    )}>
                      <WorkspaceIcon name="swap" />
                      换一批
                    </button>
                  </div>
                  {preview.source === 'agent' && latestResponse && (
                    <p className="swap-feedback" role="status">{latestResponse}</p>
                  )}
                  {!preview.options.length && <p>暂时没有符合条件的候选菜，可以在底部换一种说法。</p>}
                  <div className="candidate-grid">
                    {preview.options.map((option) => (
                      <section className="swap-option" key={option.id}>
                        <strong>{option.name}</strong>
                        <small>约 {option.minutes} 分钟</small>
                        <p>{option.reason}</p>
                        <p>{option.added.length ? '需要额外采购' : '无需额外添购'}</p>
                        <div className="recipe-actions">
                          {tutorialButton(option.id, option.name)}
                          <button disabled={busy} onClick={() => menuAction(
                            preview.mode === 'add' ? 'choose_add' : 'choose',
                            run.menu!.dishes.find((dish) => dish.id === preview.dish_id),
                            option,
                          )}>
                            {preview.mode === 'add' ? '添加这道' : '换成这道'}
                          </button>
                        </div>
                      </section>
                    ))}
                  </div>
                </div>
              )}
              {run.undo_swap && (
                <div className="undo-swap">
                  餐单已修改{' '}
                  <button disabled={busy} onClick={() => menuAction('undo')}>
                    撤销修改
                  </button>
                </div>
              )}
              <div className="stage-actions">
                {!(run.confirmed ?? run.ready) ? (
                  <button
                    className="primary"
                    disabled={busy || needsClarification}
                    onClick={() => menuAction('confirm')}
                  >
                    就做这套 <WorkspaceIcon name="arrow" />
                  </button>
                ) : (
                  <button className="primary" onClick={() => setStageOverride(2)}>
                    查看待买清单 <WorkspaceIcon name="arrow" />
                  </button>
                )}
              </div>
            </section>
          )}
          {stage === 2 && run?.menu && (
            <>
              <MealReports shopping={run.shopping} nutrition={run.nutrition} />
              <div className="stage-actions">
                <button disabled={busy} onClick={() => setStageOverride(1)}>
                  查看餐单
                </button>
                {!run.shopping && !run.nutrition && (
                  <button disabled={busy || needsClarification} onClick={() => menuAction('confirm')}>
                    生成采购与营养
                  </button>
                )}
                {run.ready ? (
                  <button className="primary" onClick={() => setStageOverride(null)}>
                    查看烹饪流程 <WorkspaceIcon name="arrow" />
                  </button>
                ) : (
                  <button className="primary" disabled={busy || needsClarification} onClick={() => menuAction('ready')}>
                    食材已备齐 <WorkspaceIcon name="arrow" />
                  </button>
                )}
              </div>
            </>
          )}
          {stage === 3 && run?.timeline && <CookingFlow timeline={run.timeline} busy={busy} onMark={mark} />}
          {stage === 3 && run?.ready && !run.timeline && (
            <section className="surface action-notice">
              <h2>{storedKitchen ? '生成烹饪流程' : '配置厨房'}</h2>
              {storedKitchen && latestResponse && /需要|冲突|缺少/.test(latestResponse) ? (
                <Markdown remarkPlugins={[remarkGfm]} components={{img: () => null}}>
                  {latestResponse}
                </Markdown>
              ) : (
                <p>告诉灶边厨房里有哪些设备，以便安排可以同时进行的步骤。</p>
              )}
              <button
                className="primary"
                disabled={busy || needsClarification}
                onClick={() => (storedKitchen ? menuAction('schedule') : openKitchen())}
              >
                {storedKitchen ? '生成流程' : '配置厨房'}
              </button>
            </section>
          )}
        </div>
      </main>
      <footer className="workspace-footer">
        {error && (
          <div className="input-error" role="alert">
            <span>{error}</span>
            {!run ? (
              <button onClick={() => location.reload()}>重新连接</button>
            ) : (
              <CloseButton onClose={() => setError('')} />
            )}
          </div>
        )}
        {(busy || !!progress?.length) && (
          <section className="tool-progress" role="status" aria-label="工具调用">
            <strong>{busy ? '正在处理' : '工具调用'}</strong>
            {progress?.length ? (
              <ul>
                {progress.map((tool) => (
                  <li key={tool.id} className={tool.status}>
                    <span>{toolLabels[tool.name] ?? tool.name}</span>
                    <small>{toolStatus[tool.status]}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <span className="tool-waiting">请稍候…</span>
            )}
            {!busy && <CloseButton onClose={() => setProgress(null)} />}
          </section>
        )}
        <MealInput
          draft={draft}
          onDraft={setDraft}
          file={file}
          onRemovePhoto={() => setFile(null)}
          onOpenCamera={() => setCameraOpen(true)}
          onSend={() => send()}
          onGuide={() => guide.current?.showModal()}
          busy={busy}
          disabled={!run || !saved || !!openTutorial || cameraOpen}
          sessionId={run?.session_id}
          onVoiceStart={() => void stopSpeech().catch(() => {})}
          onAttention={announce}
          placeholder={
            ['输入食材，如番茄、鸡蛋、牛肉', '说说想换的菜或想吃什么…', '补充刚买到的食材…', '输入烹饪问题…'][stage]
          }
        />
      </footer>
      <dialog className="session-drawer sheet" ref={sessionDrawer} aria-labelledby="history-title">
        <div className="bar">
          <h2 id="history-title">历史餐单</h2>
          <CloseButton onClose={() => sessionDrawer.current?.close()} />
        </div>
        <nav className="sheet-content session-list" aria-label="历史餐单">
          {sessions.map((entry) => (
            <button
              key={entry.id}
              disabled={controlsDisabled}
              aria-current={entry.id === run?.session_id ? 'page' : undefined}
              onClick={() => switchSession(entry.id)}
            >
              {entry.title}
              {entry.id === run?.session_id ? <WorkspaceIcon name="check" /> : <WorkspaceIcon name="chevron" />}
            </button>
          ))}
        </nav>
        <div className="sheet-footer">
          <button className="primary" disabled={controlsDisabled} onClick={() => switchSession()}>
            <WorkspaceIcon name="plus" />
            新一餐
          </button>
        </div>
      </dialog>
      <dialog ref={settings} className="sheet" aria-labelledby="settings-title">
        <div className="bar">
          <h2 id="settings-title">设置</h2>
          <CloseButton onClose={() => settings.current?.close()} />
        </div>
        <div className="sheet-content setting-list">
          <button disabled={controlsDisabled} onClick={openPreferences}>
            <WorkspaceIcon name="settings" />
            <span>
              饮食偏好<small>{saved?.servings} 人用餐 · 过敏与忌口</small>
            </span>
            <WorkspaceIcon name="chevron" />
          </button>
          <button disabled={controlsDisabled} onClick={openKitchen}>
            <WorkspaceIcon name="kitchen" />
            <span>
              厨房配置<small>下厨人数、灶眼与锅具</small>
            </span>
            <WorkspaceIcon name="chevron" />
          </button>
          <button
            onClick={() => {
              settings.current?.close();
              guide.current?.showModal();
            }}
          >
            <WorkspaceIcon name="keyboard" />
            <span>按键指南</span>
            <WorkspaceIcon name="chevron" />
          </button>
          {desktop && (
            <button disabled={busy} onClick={() => window.close()}>
              <WorkspaceIcon name="power" />
              <span>
                退出灶边<small>F11 切换全屏 · Alt + F4 退出</small>
              </span>
            </button>
          )}
        </div>
      </dialog>
      <dialog ref={guide} className="sheet" aria-labelledby="guide-title">
        <div className="bar">
          <h2 id="guide-title">按键指南</h2>
          <CloseButton onClose={() => guide.current?.close()} />
        </div>
        <div className="sheet-content">
          <ButtonGuide />
        </div>
      </dialog>
      {cameraOpen && (
        <IngredientCamera
          onClose={() => setCameraOpen(false)}
          onPhoto={(photo) => {
            setCameraOpen(false);
            setFile(photo);
            void send(photo);
          }}
        />
      )}
      {openTutorial && (
        <TutorialDialog key={openTutorial.src} tutorial={openTutorial} onClose={() => setOpenTutorial(null)} />
      )}
      <dialog className="sheet" ref={kitchenDialog} aria-labelledby="kitchen-title">
        <div className="bar">
          <h2 id="kitchen-title">厨房配置</h2>
          <CloseButton onClose={() => kitchenDialog.current?.close()} />
        </div>
        <div className="sheet-content">
          <p className="hint">选择可同时使用的数量，没有的设备设为 0。</p>
          {(Object.keys(kitchenLabels) as (keyof Kitchen)[]).map((key) => (
            <Counter
              key={key}
              label={kitchenLabels[key]}
              min={key === 'cooks' ? 1 : 0}
              max={['steamer', 'rice_cooker', 'oven'].includes(key) ? 4 : 8}
              value={equipment[key]}
              onChange={(value) => setEquipment({...equipment, [key]: value})}
            />
          ))}
        </div>
        <div className="sheet-footer">
          {error && <p role="alert">{error}</p>}
          <button className="primary" disabled={busy} onClick={saveKitchen}>
            {run?.ready ? '保存并生成流程' : '保存厨房配置'}
          </button>
        </div>
      </dialog>
      <dialog className="sheet" ref={dialog} aria-labelledby="prefs-title">
        <div className="bar">
          <h2 id="prefs-title">饮食偏好</h2>
          <CloseButton onClose={() => dialog.current?.close()} />
        </div>
        {prefs && (
          <>
            <div className="sheet-content">
              <Counter
                label="用餐人数"
                min={1}
                max={20}
                value={prefs.servings}
                onChange={(servings) => change({servings})}
              />
              <h3>过敏信息</h3>
              <div className="chips">
                {Object.entries(allergyLabels).map(([id, label]) => (
                  <button
                    key={id}
                    aria-pressed={prefs.allergens.includes(id)}
                    onClick={() => change({allergens: toggle(prefs.allergens, id)})}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={prefs.dietary_rules.includes('vegetarian')}
                  onChange={(e) => change({dietary_rules: e.target.checked ? ['vegetarian'] : []})}
                />
                蛋奶素（不含肉鱼）
              </label>
              <h3>不吃的食材</h3>
              <input
                className="food-search"
                type="search"
                placeholder="搜索食材"
                aria-label="搜索食材"
                value={foodSearch}
                onChange={(event) => setFoodSearch(event.target.value)}
              />
              <div className="chips">
                {Object.entries(catalog)
                  .filter(([, item]) => item.name.includes(foodSearch.trim()))
                  .map(([id, v]) => (
                    <button
                      key={id}
                      aria-pressed={prefs.excluded_ingredient_ids.includes(id)}
                      onClick={() => change({excluded_ingredient_ids: toggle(prefs.excluded_ingredient_ids, id)})}
                    >
                      {v.name}
                    </button>
                  ))}
                {!Object.values(catalog).some((item) => item.name.includes(foodSearch.trim())) && (
                  <p className="hint">没有匹配的食材</p>
                )}
              </div>
              <p className="hint">偏好适用于所有餐单。照片无法确认包装成分与交叉接触，请核对标签。</p>
            </div>
            <div className="sheet-footer">
              {error && <p role="alert">{error}</p>}
              <button className="primary" disabled={!dirty || busy} onClick={() => action(save)}>
                {run?.menu ? '保存并重新搭配' : '保存偏好'}
              </button>
            </div>
          </>
        )}
      </dialog>
    </div>
  );
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
