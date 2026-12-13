import {useEffect, useRef, useState} from 'react';
import {useGpioButtons} from './gpio-buttons';
import {recognizeChapterCommand, type VoicePhase} from './voice-input';

type Attempt = {controller: AbortController; stop?: () => void; finishing?: boolean};

const status: Record<VoicePhase, string> = {
  idle: '按住语音键说「上一步」或「下一步」，松开后识别。',
  starting: '正在启动麦克风…',
  listening: '正在录音，松开语音键后识别。',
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

  function cancel(attempt: Attempt) {
    active.current = null;
    attempt.controller.abort();
    setPhase('idle');
  }

  useGpioButtons(event => {
    if (disabled) return;
    const attempt = active.current;
    if (!event) {
      if (attempt && !attempt.finishing) cancel(attempt);
      return;
    }
    if (event.action !== 'voice') return;
    if (event.pressed) {
      if (!attempt) void recordCommand();
    } else if (attempt && !attempt.finishing) {
      if (!attempt.stop) {
        cancel(attempt);
        setNotice('麦克风还在启动，请重新按住语音键。');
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
  });

  async function recordCommand() {
    const attempt: Attempt = {controller:new AbortController()};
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

  return <div className="tutorial-voice">
    <p className="tutorial-voice-status">{disabled ? '正在等待视频加载…' : status[phase]}</p>
    <p className="tutorial-voice-status" role="status">{notice}</p>
  </div>;
}
