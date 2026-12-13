import {useEffect, useRef, useState} from 'react';
import {useGpioButtons} from './gpio-buttons';
import {recognizeChapterCommand, type VoicePhase} from './voice-input';

type Trigger = 'gpio' | 'keyboard' | number;
type Attempt = {trigger: Trigger; controller: AbortController; stop?: () => void; finishing?: boolean};

const status: Record<VoicePhase, string> = {
  idle: '按住语音键说「上一步」或「下一步」',
  starting: '正在启动麦克风…',
  listening: '正在听，松开后跳转',
  transcribing: '正在识别语音指令…',
};

export default function TutorialVoiceControl({disabled, onTranscript}: {
  disabled: boolean;
  onTranscript: (text: string) => string;
}) {
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [notice, setNotice] = useState('');
  const active = useRef<Attempt | null>(null);

  useEffect(() => {
    setPhase('idle');
    setNotice('');
    return () => {
      const attempt = active.current;
      active.current = null;
      attempt?.controller.abort();
    };
  }, [disabled]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function cancel(attempt: Attempt) {
    active.current = null;
    attempt.controller.abort();
    setPhase('idle');
  }

  useGpioButtons(event => {
    if (!event) {
      const attempt = active.current;
      if (attempt && !attempt.finishing) cancel(attempt);
    } else if (event.action === 'voice') {
      if (event.pressed) void recordCommand('gpio');
      else release('gpio');
    }
  });

  function release(trigger: Trigger, cancelled = false) {
    const attempt = active.current;
    if (!attempt || attempt.trigger !== trigger || attempt.finishing) return;
    if (cancelled || !attempt.stop) {
      cancel(attempt);
      if (!cancelled) setNotice('请按住语音键，等麦克风启动后再说。');
      return;
    }
    attempt.finishing = true;
    setPhase('transcribing');
    try {
      attempt.stop();
    } catch {
      cancel(attempt);
      setNotice('无法结束录音，请重试。');
    }
  }

  async function recordCommand(trigger: Trigger) {
    if (disabled || active.current) return;
    const attempt: Attempt = {trigger, controller:new AbortController()};
    active.current = attempt;
    setPhase('starting');
    setNotice('');
    try {
      const text = await recognizeChapterCommand(
        attempt.controller.signal,
        stop => {
          if (active.current !== attempt) return;
          attempt.stop = stop;
          setPhase('listening');
        },
        () => {
          if (active.current !== attempt) return;
          attempt.finishing = true;
          setPhase('transcribing');
        },
      );
      if (active.current !== attempt) return;
      const result = onTranscript(text);
      console.info('[视频语音]', {event:'章节判定', text, result:result || '未匹配章节指令'});
      setNotice(result || '没有听清，请再按住语音键说一次。');
    } catch (error) {
      if (active.current !== attempt) return;
      console.warn('[视频语音]', {event:'录音中断', error});
      setNotice(error instanceof Error ? error.message : '语音跳转暂时不可用。');
    } finally {
      if (active.current === attempt) {
        active.current = null;
        setPhase('idle');
      }
    }
  }

  return <>
    <p className="tutorial-voice-status" role="status">
      {!disabled && !notice && phase === 'idle' && <span className="tutorial-keys-hint">实体键与下方按钮同序</span>}
      {disabled ? '正在等待视频加载…' : notice || status[phase]}
    </p>
    <button type="button" className="tutorial-voice" disabled={disabled || phase === 'transcribing'}
      aria-pressed={phase === 'listening'} aria-label="按住语音键说上一步或下一步"
      onPointerDown={event => {
        if (event.button !== 0 || !event.isPrimary) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        void recordCommand(event.pointerId);
      }}
      onPointerUp={event => release(event.pointerId)}
      onPointerCancel={event => release(event.pointerId, true)}
      onLostPointerCapture={event => release(event.pointerId, true)}
      onContextMenu={event => event.preventDefault()}
      onKeyDown={event => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        if (!event.repeat) void recordCommand('keyboard');
      }}
      onKeyUp={event => {
        if (event.key === ' ' || event.key === 'Enter') release('keyboard');
      }}
      onBlur={() => release('keyboard', true)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <rect x="8.5" y="2" width="7" height="13" rx="3.5"/>
        <path d="M5 10v1a7 7 0 0 0 14 0v-1M12 18v4m-3 0h6"/>
      </svg>
      {phase === 'listening' ? '松开识别' : '按住说话'}
    </button>
  </>;
}
