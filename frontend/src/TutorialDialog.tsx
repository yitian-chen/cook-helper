import {createElement, useEffect, useId, useRef, useState} from 'react';
import {useGpioButtons} from './gpio-buttons';
import TutorialVoiceControl from './TutorialVoiceControl';
import './tutorial-dialog.css';

export type Tutorial = {
  title: string;
  src: string;
  chapters: {title: string; time: number}[];
  source?: {creator: string; url: string};
};

type GesturePlayer = HTMLElement & {
  enableCamera?: () => Promise<boolean>;
  disableCamera?: () => void;
};

type GestureError = {code: string; name?: string};
const cameraErrors: Record<string, string> = {
  NotAllowedError: '请允许访问摄像头，再开启手势。',
  NotFoundError: '没有检测到摄像头。',
  NotReadableError: '摄像头可能正被其他程序使用。',
};

let gestureModule: Promise<void> | undefined;

function loadGesturePlayer() {
  if (customElements.get('gesture-video-player')) return Promise.resolve();
  if (!gestureModule) {
    // Serve the player as a public asset so Vite leaves its relative model imports intact.
    gestureModule = new Promise<void>((resolve, reject) => {
      const script = document.createElement('script');
      script.type = 'module';
      script.src = '/gesture-player/gesture-video-player.js';
      script.onload = () => resolve();
      script.onerror = () => {
        script.remove();
        gestureModule = undefined;
        reject(new Error('Could not load gesture player'));
      };
      document.head.append(script);
    });
  }
  return gestureModule;
}

function formatTime(time: number) {
  const seconds = Math.floor(time);
  const minutes = Math.floor(seconds / 60);
  return String(minutes) + ':' + String(seconds % 60).padStart(2, '0');
}

export default function TutorialDialog({tutorial, onClose}: {
  tutorial: Tutorial;
  onClose: () => void;
}) {
  const titleId = useId();
  const chapterId = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const player = useRef<GesturePlayer>(null);
  const video = useRef<HTMLVideoElement>(null);
  const request = useRef(0);
  const chapterList = useRef<HTMLOListElement>(null);
  const [playing, setPlaying] = useState(false);
  const [camera, setCamera] = useState<'off' | 'starting' | 'on'>('off');
  const [scrubTime, setScrubTime] = useState<number|null>(null);
  const [cameraError, setCameraError] = useState('');
  const [videoError, setVideoError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [chapter, setChapter] = useState(-1);
  const hasChapters = tutorial.chapters.length > 0;

  useEffect(() => {
    const list = chapterList.current;
    const item = list?.children[chapter];
    if (!list || !item) return;
    const viewport = list.getBoundingClientRect();
    const row = item.getBoundingClientRect();
    if (row.top < viewport.top) list.scrollTop += row.top - viewport.top;
    else if (row.bottom > viewport.bottom) list.scrollTop += row.bottom - viewport.bottom;
  }, [chapter]);

  useEffect(() => {
    const modal = dialog.current;
    const element = player.current;
    const media = video.current;
    if (media) media.volume = 0.6;
    if (modal && !modal.open) modal.showModal();
    function onGestureError(event: Event) {
      const error = (event as CustomEvent<GestureError>).detail;
      if (error.code === 'PLAY_BLOCKED') {
        setCameraError('请先点一下播放键，再用手势控制。');
      } else {
        setCameraError(cameraErrors[error.name ?? ''] ?? '手势暂时无法启动，可以继续使用播放控件。');
      }
    }
    const onCameraOff = () => {setCamera('off'); setScrubTime(null);};
    const onScrub = (event: Event) => setScrubTime((event as CustomEvent<{time:number|null}>).detail.time);
    element?.addEventListener('gep-error', onGestureError);
    element?.addEventListener('gep-camera-off', onCameraOff);
    element?.addEventListener('gep-scrub', onScrub);
    void startCamera();
    return () => {
      request.current += 1;
      element?.removeEventListener('gep-error', onGestureError);
      element?.removeEventListener('gep-camera-off', onCameraOff);
      element?.removeEventListener('gep-scrub', onScrub);
      element?.disableCamera?.();
      if (media && !media.paused) media.pause();
    };
  }, []);

  useGpioButtons(event => {
    if (event?.pressed && event.action !== 'voice') controlPlayback(event.action);
  });

  function controlPlayback(action: 'play_pause' | 'rewind' | 'forward') {
    const media = video.current;
    if (!dialog.current?.open || !media) return;
    if (action === 'play_pause') {
      if (media.paused) {
        void media.play().catch(error => {
          if (error.name !== 'AbortError') setCameraError('请先点一下播放键，再用实体按钮控制。');
        });
      } else {
        media.pause();
      }
    } else if (Number.isFinite(media.duration)) {
      const delta = action === 'forward' ? 15 : -15;
      media.currentTime = Math.min(media.duration, Math.max(0, media.currentTime + delta));
    }
  }

  function closeTutorial() {
    request.current += 1;
    player.current?.disableCamera?.();
    if (video.current && !video.current.paused) video.current.pause();
    onClose();
  }

  function toggleCamera() {
    if (camera !== 'off') {
      request.current += 1;
      player.current?.disableCamera?.();
      setCamera('off');
      return;
    }
    void startCamera();
  }

  async function startCamera() {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError('请用本机地址或 HTTPS 打开手势功能。');
      return;
    }

    const generation = ++request.current;
    setCamera('starting');
    try {
      await loadGesturePlayer();
      if (request.current !== generation) return;
      const enabled = await player.current?.enableCamera?.();
      if (request.current === generation) setCamera(enabled ? 'on' : 'off');
    } catch {
      if (request.current !== generation) return;
      setCamera('off');
      setCameraError('手势播放器加载失败，可以继续使用播放控件。');
    }
  }

  function chapterAt(time: number) {
    let active = -1;
    for (const [index, item] of tutorial.chapters.entries()) {
      if (item.time > time + 0.05) break;
      active = index;
    }
    return active;
  }

  function updateChapter() {
    setChapter(chapterAt(video.current?.currentTime ?? 0));
  }

  function seekChapter(index: number) {
    const element = video.current;
    if (!element || !Number.isFinite(element.duration)) return false;
    element.currentTime = Math.min(tutorial.chapters[index].time, element.duration);
    setChapter(index);
    return true;
  }

  function jumpByVoice(text: string) {
    if (!dialog.current?.open) return '';
    const command = text.normalize('NFKC').replace(/[\s\p{P}]/gu, '');
    // One recording can contain several attempts. Apply the latest complete command once.
    const matches = command.matchAll(/([上下])(?:一)?(?:步|部|章(?:节|節)?|[个個](?:章(?:节|節)?)?)/gu);
    let direction: string | undefined;
    for (const match of matches) direction = match[1];
    if (!direction) return '';

    const current = chapterAt(video.current?.currentTime ?? 0);
    const target = current + (direction === '上' ? -1 : 1);
    if (target < 0) return '已经是最前面的章节。';
    if (target >= tutorial.chapters.length) return '已经是最后一个章节。';
    return seekChapter(target) ? '已跳到「' + tutorial.chapters[target].title + '」。' : '请等视频加载后重试。';
  }

  const media = <video ref={video} slot="media" className="tutorial-video" src={tutorial.src}
    aria-label={tutorial.title} controls playsInline preload="metadata"
    onLoadedMetadata={() => {setLoaded(true); updateChapter();}}
    onTimeUpdate={updateChapter} onSeeked={updateChapter}
    onPlay={() => {
      setPlaying(true);
      setCameraError(current => current.startsWith('请先点一下播放键') ? '' : current);
    }}
    onPause={() => setPlaying(false)}
    onError={() => {setVideoError(true); setLoaded(false);}}/>;

  const gestureLabel = camera === 'on' ? '手势已开' : camera === 'starting' ? '启动中…' : '开启手势';
  const title = tutorial.title.replace(/教学视频$/, '') || tutorial.title;

  return <dialog className="tutorial-dialog" ref={dialog} aria-labelledby={titleId} onClose={closeTutorial}>
    <header className="tutorial-header">
      <button type="button" className="tutorial-back" aria-label="返回，关闭视频" onClick={() => dialog.current?.close()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
        <span>返回</span>
      </button>
      <h2 id={titleId}>{title}</h2>
      <button type="button" className="tutorial-camera" onClick={toggleCamera}
        aria-label={camera === 'starting' ? '取消开启手势' : '手势控制'} aria-pressed={camera === 'on'}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M8 13V5.5a1.5 1.5 0 0 1 3 0v5M11 8V3.5a1.5 1.5 0 0 1 3 0v7M14 8V5a1.5 1.5 0 0 1 3 0v6M17 9V8a1.5 1.5 0 0 1 3 0v7a7 7 0 0 1-7 7h-.5a7 7 0 0 1-5.6-2.8l-4.2-5.7c-1.4-2 1-3.6 2.6-2.3L8 13"/>
        </svg>
        {gestureLabel}
      </button>
    </header>
    <div className={hasChapters ? 'tutorial-layout has-chapters' : 'tutorial-layout'}>
      <div className="tutorial-player">
        <div className="tutorial-screen">
          {createElement('gesture-video-player', {ref: player, tutorial: '', className: 'tutorial-media'}, media)}
          {scrubTime !== null && <span className="tutorial-scrub">拖动至 {formatTime(scrubTime)}</span>}
          {videoError && <p className="tutorial-warning" role="alert">视频无法播放，请检查视频文件。</p>}
        </div>
        <div className="tutorial-info">
          {cameraError ? <p role="status">{cameraError}</p> :
            camera === 'on' && <p>张手播放 · 握拳暂停 · 捏合左右拖动</p>}
          {tutorial.source && <a className="tutorial-source" href={tutorial.source.url} target="_blank" rel="noreferrer"
            aria-label={'打开原视频 ' + (tutorial.source.creator ?? '')}>
            <span>{tutorial.source.creator || '原视频'}</span>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16 19 5m-9 0h9v9"/></svg>
          </a>}
        </div>
      </div>
      {hasChapters && <section className="tutorial-chapters" aria-labelledby={chapterId}>
        <h3 id={chapterId}>视频章节</h3>
        <ol ref={chapterList}>
          {tutorial.chapters.map((item, index) => <li key={index}>
            <button type="button" disabled={!loaded} aria-current={index === chapter ? 'step' : undefined}
              onClick={() => seekChapter(index)}>
              <span>{item.title}</span>
              <span className="tutorial-time">{formatTime(item.time)}</span>
            </button>
          </li>)}
        </ol>
      </section>}
    </div>
    <div className="tutorial-controls" role="group" aria-label="实体按键与屏幕控制">
      {hasChapters && <TutorialVoiceControl disabled={!loaded} onTranscript={jumpByVoice}/>}
      <button className="tutorial-play" type="button" disabled={videoError} onClick={() => controlPlayback('play_pause')}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path fill="currentColor" d={playing ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M6 4v16l14-8z'}/>
        </svg>
        {playing ? '暂停' : '播放'}
      </button>
      <button type="button" disabled={!loaded} onClick={() => controlPlayback('rewind')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14l-10-7zM22 5v14l-10-7z"/></svg>
        快退 15 秒
      </button>
      <button type="button" disabled={!loaded} onClick={() => controlPlayback('forward')}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14l10-7zM2 5v14l10-7z"/></svg>
        快进 15 秒
      </button>
    </div>
  </dialog>;
}
