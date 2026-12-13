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
  NotAllowedError: '摄像头权限未开启。可以在浏览器中授权后重试。',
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
  const [camera, setCamera] = useState<'off' | 'starting' | 'on'>('off');
  const [scrubTime, setScrubTime] = useState<number|null>(null);
  const [cameraError, setCameraError] = useState('');
  const [videoError, setVideoError] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [chapter, setChapter] = useState(-1);

  useEffect(() => {
    const modal = dialog.current;
    const element = player.current;
    const media = video.current;
    if (media) media.volume = 0.6;
    if (modal && !modal.open) modal.showModal();
    function onGestureError(event: Event) {
      const error = (event as CustomEvent<GestureError>).detail;
      if (error.code === 'PLAY_BLOCKED') {
        setCameraError('浏览器暂未允许手势播放，请先用播放器的播放按钮启动视频。');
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
    const media = video.current;
    if (!event?.pressed || event.action === 'voice' || !dialog.current?.open || !media) return;
    if (event.action === 'play_pause') {
      if (media.paused) {
        void media.play().catch(() => {
          setCameraError('浏览器暂未允许实体按钮播放，请先点击视频的播放按钮。');
        });
      } else {
        media.pause();
      }
    } else if (Number.isFinite(media.duration)) {
      const delta = event.action === 'forward' ? 15 : -15;
      media.currentTime = Math.min(media.duration, Math.max(0, media.currentTime + delta));
    }
  });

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
      setCameraError('请在支持摄像头的浏览器中通过本机地址或 HTTPS 打开手势功能。');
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
    onPlay={() => setCameraError(current => current.startsWith('浏览器暂未允许') ? '' : current)}
    onError={() => {setVideoError(true); setLoaded(false);}}/>;

  return <dialog className="tutorial-dialog" ref={dialog} aria-labelledby={titleId} onClose={closeTutorial}>
    <header className="tutorial-header">
      <h2 id={titleId}>{tutorial.title}</h2>
      <button type="button" onClick={() => dialog.current?.close()}>关闭</button>
    </header>
    <div className={tutorial.chapters.length ? 'tutorial-layout has-chapters' : 'tutorial-layout'}>
      <div className="tutorial-player">
        {createElement('gesture-video-player', {ref: player, tutorial: '', className: 'tutorial-media'}, media)}
        {videoError && <p className="tutorial-warning" role="alert">视频无法播放，请检查文件或使用来源链接观看。</p>}
        <div className="tutorial-camera">
          <button type="button" aria-pressed={camera === 'on'} onClick={toggleCamera}>
            {camera === 'off' ? '开启手势' : camera === 'on' ? '关闭手势' : '取消开启'}
          </button>
          <span role="status">{camera === 'starting' ? '正在启动摄像头…' : camera === 'on' ? (scrubTime===null?'手势已开启':'捏合拖动 · '+formatTime(scrubTime)) : '摄像头未开启'}</span>
        </div>
        <p className="tutorial-gestures">张开手掌继续，握拳暂停。拇指与食指捏合，至少伸直一根其他手指，再左右移动。</p>
        {cameraError && <p className="tutorial-warning" role="status">{cameraError}</p>}
        {!!tutorial.chapters.length && <TutorialVoiceControl disabled={!loaded} onTranscript={jumpByVoice}/>}
        {tutorial.source && <a className="tutorial-source" href={tutorial.source.url} target="_blank" rel="noreferrer">
          {tutorial.source.creator ? tutorial.source.creator + ' · 原视频' : '原视频'}
        </a>}
      </div>
      {!!tutorial.chapters.length && <section className="tutorial-chapters" aria-labelledby={chapterId}>
        <h3 id={chapterId}>视频章节</h3>
        <ol>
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
  </dialog>;
}
