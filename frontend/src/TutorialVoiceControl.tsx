import {useEffect, useRef, useState} from 'react';
import {recognizeVoice, type VoicePhase} from './voice-input';

type VoiceAttempt = {controller: AbortController; stop?: () => void};

const recordingLimitMs = 4000;
const voiceStatus: Record<VoicePhase, string> = {
  idle: '',
  starting: '正在启动麦克风…',
  listening: '正在听，请说「上一步」或「下一步」。',
  transcribing: '正在识别指令…',
};

export default function TutorialVoiceControl({disabled, onTranscript}: {
  disabled: boolean;
  onTranscript: (text: string) => string;
}) {
  const [phase, setPhase] = useState<VoicePhase>('idle');
  const [notice, setNotice] = useState('');
  const attempt = useRef<VoiceAttempt | null>(null);

  useEffect(() => {
    setPhase('idle');
    return () => {
      const active = attempt.current;
      attempt.current = null;
      active?.controller.abort();
    };
  }, [disabled]);

  function cancel(active: VoiceAttempt) {
    attempt.current = null;
    active.controller.abort();
    setPhase('idle');
  }

  async function toggleVoice() {
    const active = attempt.current;
    if (active) {
      if (!active.stop) {
        cancel(active);
        return;
      }
      try {
        const stop = active.stop;
        active.stop = undefined;
        stop();
        setPhase('transcribing');
      } catch {
        cancel(active);
        setNotice('无法结束录音，请重试。');
      }
      return;
    }

    const next: VoiceAttempt = {controller: new AbortController()};
    attempt.current = next;
    setNotice('');
    setPhase('starting');
    try {
      const text = (await recognizeVoice(
        next.controller.signal,
        stop => {
          if (attempt.current !== next) return;
          next.stop = stop;
          setPhase('listening');
        },
        () => {
          if (attempt.current !== next) return;
          next.stop = undefined;
          setPhase('transcribing');
        },
        recordingLimitMs,
      )).trim();

      if (attempt.current === next) {
        setNotice(text ? onTranscript(text) : '没有听清，请再说一次。');
      }
    } catch (error) {
      if (attempt.current === next) {
        setNotice(error instanceof Error ? error.message : '语音跳转暂时不可用。');
      }
    } finally {
      if (attempt.current === next) {
        attempt.current = null;
        setPhase('idle');
      }
    }
  }

  return <div className="tutorial-voice">
    <button type="button" disabled={disabled} onClick={toggleVoice}>
      {phase === 'idle' ? '语音跳转' : phase === 'listening' ? '结束录音' : '取消'}
    </button>
    <p className="tutorial-voice-status" role="status">
      {notice || voiceStatus[phase] || '说「上一步」或「下一步」'}
    </p>
  </div>;
}
