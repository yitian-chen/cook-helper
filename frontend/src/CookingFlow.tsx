import {useCallback, useEffect, useRef, useState} from 'react';
import './cooking-flow.css';

type Task = {
 id: string;
 dish: string;
 action: string;
 start: number;
 end: number;
 after: string[];
 hands: number;
};

export type CookingTimeline = {id: string; minutes: number; steps: Task[]; done: string[]};
type Stage = {tasks: Task[]; start: number; end: number; waiting: boolean};

function makeDishRows(steps: Task[]) {
 const dishes = new Map<string, Task[][]>();
 for (const task of [...steps].sort((a, b) => a.start - b.start || a.end - b.end)) {
  const tracks = dishes.get(task.dish) ?? [];
  const free = tracks.find(track => track.at(-1)!.end <= task.start);
  if (free) {
   free.push(task);
  } else {
   tracks.push([task]);
   dishes.set(task.dish, tracks);
  }
 }
 return [...dishes].map(([dish, tracks]) => ({
  dish,
  tracks: tracks.map(groupStages),
 }));
}

function groupStages(tasks: Task[]) {
 const stages: Stage[] = [];
 for (const task of tasks) {
  const previous = stages.at(-1);
  if (previous && previous.end === task.start && previous.waiting === !task.hands &&
      previous.tasks.length < 3 && task.after.includes(previous.tasks.at(-1)!.id)) {
   previous.tasks.push(task);
   previous.end = task.end;
  } else {
   stages.push({tasks: [task], start: task.start, end: task.end, waiting: !task.hands});
  }
 }
 return stages;
}

// All lanes share the same time coordinates. Stretch dense intervals to fit cards.
function makeTimeScale(stages: Stage[], duration: number) {
 const times = [...new Set([0, duration, ...stages.flatMap(stage => [stage.start, stage.end])])]
  .sort((a, b) => a - b);
 const endings = new Map<number, Stage[]>();
 for (const stage of stages) {
  const group = endings.get(stage.end) ?? [];
  group.push(stage);
  endings.set(stage.end, group);
 }
 const x = new Map<number, number>([[0, 0]]);
 for (let i = 1; i < times.length; i++) {
  const before = times[i - 1];
  const minute = times[i];
  let position = x.get(before)! + Math.min(180, (minute - before) * 6);
  for (const stage of endings.get(minute) ?? []) {
   // Aim for two lines of Chinese text. Longer labels expand the lane vertically.
   const minimum = Math.max(144, Math.min(256, Math.ceil(stageLabel(stage).length / 2) * 18 + 36));
   position = Math.max(position, x.get(stage.start)! + minimum);
  }
  x.set(minute, position);
 }
 return x;
}

function stageLabel(stage: Stage) {
 return stage.tasks.map(task => task.action.split(/[，,；;]/, 1)[0]).join('、');
}

function TimelineScrollButtons({scroller, onManualView}: {
 scroller: React.RefObject<HTMLDivElement | null>;
 onManualView: () => void;
}) {
 const [canGoBack, setCanGoBack] = useState(false);
 const [canGoForward, setCanGoForward] = useState(false);

 useEffect(() => {
  const view = scroller.current;
  if (!view) return;
  const update = () => {
   setCanGoBack(view.scrollLeft > 1);
   setCanGoForward(view.scrollLeft + view.clientWidth < view.scrollWidth - 1);
  };
  const observer = new ResizeObserver(update);
  observer.observe(view);
  if (view.firstElementChild) observer.observe(view.firstElementChild);
  view.addEventListener('scroll', update);
  return () => {
   view.removeEventListener('scroll', update);
   observer.disconnect();
  };
 }, [scroller]);

 function scroll(direction: number) {
  const view = scroller.current;
  if (view) {
   onManualView();
   view.scrollBy({left:direction * view.clientWidth * 0.6, behavior:'smooth'});
  }
 }

 if (!canGoBack && !canGoForward) return null;
 return <div className="flow-scroll-buttons">
  <button type="button" aria-label="查看更早的步骤" disabled={!canGoBack} onClick={() => scroll(-1)}>
   <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M15 5l-7 7 7 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
   </svg>
  </button>
  <button type="button" aria-label="查看后面的步骤" disabled={!canGoForward} onClick={() => scroll(1)}>
   <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M9 5l7 7-7 7" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"/>
   </svg>
  </button>
 </div>;
}

export default function CookingFlow({timeline, busy, onMark}: {
 timeline: CookingTimeline;
 busy: boolean;
 onMark: (stepIds: string[], done: boolean) => void;
}) {
 const scroller = useRef<HTMLDivElement>(null);
 const rows = makeDishRows(timeline.steps);
 const stages = rows.flatMap(row => row.tracks.flat());
 const x = makeTimeScale(stages, timeline.minutes);
 const chartWidth = x.get(timeline.minutes)!;
 const columns = new Map<number, number>();
 const intervals: string[] = [];
 let previous = 0;
 for (const [minute, position] of x) {
  columns.set(minute, columns.size + 1);
  if (position > previous) intervals.push(`minmax(0,${position - previous}fr)`);
  previous = position;
 }
 const done = new Set(timeline.done);
 const completedCount = stages.filter(stage => stage.tasks.every(task => done.has(task.id))).length;
 const unfinished = stages.filter(stage => !stage.tasks.every(task => done.has(task.id)));
 const frontierStart = unfinished.length ? Math.min(...unfinished.map(stage => stage.start)) : null;
 const adjacentCompleted = frontierStart === null ? [] : stages.filter(stage =>
  stage.end === frontierStart && stage.tasks.every(task => done.has(task.id))
 );
 const contextWidth = adjacentCompleted.reduce((width, stage) =>
  Math.max(width, (x.get(stage.end)! - x.get(stage.start)!) / 3), 0);
 const followPosition = frontierStart === null ? null : Math.max(0,
  x.get(frontierStart)! - Math.min(96, Math.max(contextWidth, contextWidth ? 32 : 0))
 );
 const followPositionRef = useRef<number | null>(followPosition);
 followPositionRef.current = followPosition;
 const manualTimer = useRef<number | null>(null);
 const manualTicker = useRef<number | null>(null);
 const autoFinishTimer = useRef<number | null>(null);
 const autoScrolling = useRef(false);
 const pointerOrigin = useRef<{x: number; y: number} | null>(null);
 const previousFollowState = useRef<{timelineId: string; doneKey: string} | null>(null);
 const [manualSeconds, setManualSeconds] = useState<number | null>(null);

 const clearManualTimers = useCallback(() => {
  if (manualTimer.current !== null) window.clearTimeout(manualTimer.current);
  if (manualTicker.current !== null) window.clearInterval(manualTicker.current);
  manualTimer.current = null;
  manualTicker.current = null;
 }, []);

 const followCurrent = useCallback((smooth = true) => {
  const view = scroller.current;
  if (!view) return;
  clearManualTimers();
  setManualSeconds(null);
  if (autoFinishTimer.current !== null) window.clearTimeout(autoFinishTimer.current);
  autoScrolling.current = true;
  const maximum = Math.max(0, view.scrollWidth - view.clientWidth);
  const target = followPositionRef.current === null ? maximum : Math.min(maximum, followPositionRef.current);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  view.scrollTo({left:target, behavior:smooth && !reducedMotion ? 'smooth' : 'auto'});
  autoFinishTimer.current = window.setTimeout(() => {
   autoScrolling.current = false;
  }, smooth && !reducedMotion ? 650 : 0);
 }, [clearManualTimers, scroller]);

 const beginManualView = useCallback(() => {
  const view = scroller.current;
  if (!view || view.scrollWidth <= view.clientWidth + 1) return;
  if (autoFinishTimer.current !== null) window.clearTimeout(autoFinishTimer.current);
  autoScrolling.current = false;
  clearManualTimers();
  const expiresAt = Date.now() + 5000;
  setManualSeconds(5);
  manualTicker.current = window.setInterval(() => {
   setManualSeconds(Math.max(1, Math.ceil((expiresAt - Date.now()) / 1000)));
  }, 250);
  manualTimer.current = window.setTimeout(() => followCurrent(), 5000);
 }, [clearManualTimers, followCurrent, scroller]);

 const doneKey = [...done].sort().join('|');
 useEffect(() => {
  const smooth = previousFollowState.current?.timelineId === timeline.id;
  previousFollowState.current = {timelineId:timeline.id, doneKey};
  const frame = window.requestAnimationFrame(() => followCurrent(smooth));
  return () => window.cancelAnimationFrame(frame);
 }, [doneKey, timeline.id, followCurrent]);

 useEffect(() => () => {
  clearManualTimers();
  if (autoFinishTimer.current !== null) window.clearTimeout(autoFinishTimer.current);
 }, [clearManualTimers]);

 const ticks = [[0, 0]];
 for (const [minute, position] of x) {
  if (position - ticks.at(-1)![1] >= 76 && chartWidth - position >= 88) ticks.push([minute, position]);
 }
 if (timeline.minutes > 0) ticks.push([timeline.minutes, chartWidth]);

 function offset(position: number) {
  return (position / Math.max(chartWidth, 1)) * 100 + '%';
 }

 return <section className="cooking-flow" aria-label="烹饪时间线">
  <div className="cooking-flow-head">
   <h2>
    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor"
     strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
     <circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>
    </svg>
    约 {timeline.minutes} 分钟上桌
   </h2>
   <div className="flow-total" aria-live="polite">
    <progress aria-label="烹饪进度" value={completedCount} max={stages.length || 1}/>
    <span>已完成 {completedCount}/{stages.length}</span>
   </div>
   <div className={'flow-follow-status' + (manualSeconds !== null ? ' manual' : '')} aria-live="polite">
    {manualSeconds !== null ? <>
     <span>手动查看中 · {manualSeconds} 秒后返回</span>
     <button type="button" onClick={() => followCurrent()}>立即返回</button>
    </> : <span>{frontierStart === null ? '全部步骤已完成' : '正在跟随当前步骤'}</span>}
   </div>
   <TimelineScrollButtons scroller={scroller} onManualView={beginManualView}/>
  </div>
  <div ref={scroller} className="flow-scroll" tabIndex={0} role="region" aria-label="可横向滚动的烹饪流程"
   onWheel={beginManualView}
   onPointerDown={event => {
    pointerOrigin.current = {x:event.clientX, y:event.clientY};
   }}
   onPointerMove={event => {
    const origin = pointerOrigin.current;
    if (origin && (event.buttons || event.pointerType === 'touch') &&
        Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 8) {
     beginManualView();
    }
   }}
   onPointerUp={() => { pointerOrigin.current = null; }}
   onPointerCancel={() => { pointerOrigin.current = null; }}>
   <div className="flow-chart" style={{minWidth:'calc(var(--flow-label-width) + ' + chartWidth + 'px)'}}>
    <div className="flow-row flow-header" aria-hidden="true">
     <span className="flow-label">菜品</span>
     <div className="flow-axis">
      {ticks.map(([minute, position]) => <span key={minute} style={{left:offset(position)}}>{minute} 分</span>)}
     </div>
    </div>
    {rows.map(({dish, tracks}) => <div className="flow-row" key={dish} role="group" aria-label={dish}>
     <div className="flow-label">{dish}</div>
     <div className="flow-dish">
      <div className="flow-guides" aria-hidden="true">
       {ticks.slice(1,-1).map(([minute, position]) => <span key={minute} style={{left:offset(position)}}/>)}
      </div>
      {tracks.map((track,index) => <div className="flow-track" key={index} style={{gridTemplateColumns:intervals.join(' ')}}>
       {track.map(stage => {
        const {tasks, start, end, waiting} = stage;
        const id = tasks[0].id;
        const complete = tasks.every(task => done.has(task.id));
        const current = !complete && start === frontierStart;
        return <button type="button" key={id}
         data-stage-id={id}
         title={`${stageLabel(stage)}，${start}–${end} 分钟`}
         className={'flow-node' + (waiting ? ' waiting' : '') + (complete ? ' completed' : '') +
          (current ? ' current' : '')}
         aria-label={dish + '，' + stageLabel(stage) + '，第 ' + start + ' 到 ' + end + ' 分钟'}
         aria-pressed={complete}
         disabled={busy}
         onClick={() => onMark(tasks.map(task => task.id), !complete)}
         style={{gridColumn:`${columns.get(start)} / ${columns.get(end)}`}}>
         <span className="flow-node-name">{stageLabel(stage)}</span>
         <span className="flow-node-time">
          {complete && <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
           <circle cx="10" cy="10" r="10" fill="currentColor"/>
           <path d="m5.5 10 3 3 6-6" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
          </svg>}
          {start}–{end} 分
         </span>
        </button>;
       })}
      </div>)}
     </div>
    </div>)}
   </div>
  </div>
  <div className="cooking-flow-meta">
   <p>点一下完成，再点撤销</p>
   <span><i className="flow-dot"/>动手<i className="flow-dot waiting"/>等待</span>
  </div>
 </section>;
}
