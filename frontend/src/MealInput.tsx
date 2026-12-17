import {useEffect, useRef, useState} from 'react';
import {recognizeVoice, type VoicePhase} from './voice-input';
import {useGpioButtons} from './gpio-buttons';
import WorkspaceIcon from './WorkspaceIcon';
import './meal-input.css';

type MealInputProps = {
  draft: string;
  onDraft: (value: string) => void;
  file: File | null;
  onRemovePhoto: () => void;
  onOpenCamera: () => void;
  onSend: () => void;
  onGuide: () => void;
  busy: boolean;
  disabled: boolean;
  placeholder: string;
  sessionId?: string;
  onVoiceStart?: () => void;
  onAttention?: (text: string) => void;
};

type VoiceAttempt = {controller: AbortController; hardware: boolean; stop?: () => void};

const voiceStatus: Record<VoicePhase, string> = {
  idle: '',
  starting: '正在启动麦克风…',
  listening: '正在听，点停止后会把识别结果填入输入框。',
  transcribing: '正在转写录音…',
};

const maxTextLength = 12000;

export default function MealInput({
  draft,
  onDraft,
  file,
  onRemovePhoto,
  onOpenCamera,
  onSend,
  onGuide,
  busy,
  disabled,
  placeholder,
  sessionId,
  onVoiceStart,
  onAttention,
}: MealInputProps) {
  const [voicePhase, setVoicePhase] = useState<VoicePhase>('idle');
  const [notice, setNotice] = useState('');
  const voiceAttempt = useRef<VoiceAttempt | null>(null);
  const latestDraft = useRef(draft);
  const blocked = busy || disabled;
  const canSend = !blocked && voicePhase === 'idle' && !!(draft.trim() || file);

  useEffect(() => {
    latestDraft.current = draft;
  }, [draft]);

  useEffect(() => {
    setNotice('');
  }, [sessionId, blocked]);

  useEffect(() => {
    setVoicePhase('idle');
    return () => {
      const attempt = voiceAttempt.current;
      voiceAttempt.current = null;
      attempt?.controller.abort();
    };
  }, [sessionId, blocked]);

  function endVoice(active: VoiceAttempt, cancel = false) {
    if (active.stop && !cancel) {
      const stop = active.stop;
      active.stop = undefined;
      setVoicePhase('transcribing');
      setNotice('');
      try {
        stop();
        return;
      } catch {
        setNotice('无法结束录音，请重试。');
      }
    }
    voiceAttempt.current = null;
    active.controller.abort();
    setVoicePhase('idle');
  }

  function toggleVoice() {
    const active = voiceAttempt.current;
    if (active) endVoice(active);
    else void startVoice(false);
  }

  useGpioButtons((event) => {
    const active = voiceAttempt.current;
    if (!event) {
      if (active?.hardware && voicePhase !== 'transcribing') endVoice(active, true);
      return;
    }
    if (event.action !== 'voice' || blocked) return;
    if (event.pressed && !active && !document.querySelector('dialog[open]')) void startVoice(true);
    if (!event.pressed && active?.hardware && voicePhase !== 'transcribing') endVoice(active);
  });

  async function startVoice(hardware: boolean) {
    onVoiceStart?.();
    const attempt: VoiceAttempt = {controller: new AbortController(), hardware};
    voiceAttempt.current = attempt;
    setVoicePhase('starting');
    setNotice('');

    try {
      const text = (
        await recognizeVoice(
          attempt.controller.signal,
          (stop) => {
            if (voiceAttempt.current !== attempt) return;
            attempt.stop = stop;
            setVoicePhase('listening');
            if (attempt.hardware) setNotice('正在录音，松开实体按键后转写。');
          },
          () => {
            if (voiceAttempt.current !== attempt) return;
            attempt.stop = undefined;
            setVoicePhase('transcribing');
            setNotice('');
          }
        )
      ).trim();
      if (voiceAttempt.current !== attempt) return;
      if (!text) {
        const message = '没有听清，可以再试一次。';
        setNotice(message);
        onAttention?.(message);
        return;
      }
      const updated = [latestDraft.current.trimEnd(), text].filter(Boolean).join(' ');
      latestDraft.current = updated.slice(0, maxTextLength);
      onDraft(latestDraft.current);
    } catch (error) {
      if (voiceAttempt.current !== attempt) return;
      const message = error instanceof Error ? error.message : '语音输入暂时不可用，可以直接输入文字。';
      setNotice(message);
      onAttention?.(message);
    } finally {
      if (voiceAttempt.current === attempt) {
        voiceAttempt.current = null;
        setVoicePhase('idle');
      }
    }
  }

  return (
    <form
      className="meal-input"
      aria-label="补充信息"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSend) {
          setNotice('');
          onSend();
        }
      }}
    >
      {file && (
        <div className="meal-input-attachment">
          <span title={file.name}>{file.name}</span>
          <button type="button" aria-label="移除照片" disabled={blocked} onClick={onRemovePhoto}>
            ×
          </button>
        </div>
      )}
      <div className="input-box">
        <textarea
          aria-label="补充食材或要求"
          maxLength={maxTextLength}
          placeholder={placeholder}
          value={draft}
          disabled={blocked}
          rows={1}
          onChange={(event) => {
            latestDraft.current = event.target.value;
            onDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && event.keyCode !== 229) {
              event.preventDefault();
              if (canSend) event.currentTarget.form?.requestSubmit();
            }
          }}
        />
        <div className="meal-input-controls">
          <button
            className="meal-input-tool"
            type="button"
            aria-label="拍照"
            title="拍照"
            disabled={blocked || voicePhase !== 'idle'}
            onClick={onOpenCamera}
          >
            <WorkspaceIcon name="camera" />
          </button>
          <button
            className="meal-input-tool"
            type="button"
            aria-label="语音输入"
            title="语音输入"
            aria-pressed={voicePhase === 'listening'}
            disabled={blocked}
            onClick={toggleVoice}
          >
            <WorkspaceIcon name={voicePhase === 'idle' ? 'mic' : 'stop'} />
          </button>
          <button className="meal-input-send" type="submit" disabled={!canSend} aria-label="发送" title="发送">
            <WorkspaceIcon name="send" />
          </button>
        </div>
      </div>
      <div className={voicePhase !== 'idle' || notice ? 'input-help has-status' : 'input-help'}>
        {voicePhase !== 'idle' || notice ? (
          <p className="meal-input-status" role="status">
            {notice || voiceStatus[voicePhase]}
          </p>
        ) : (
          <p>
            按住{' '}
            <kbd>
              <WorkspaceIcon name="mic" />
              语音键
            </kbd>{' '}
            说话，松开后转成文字
          </p>
        )}
        <button type="button" onClick={onGuide}>
          <WorkspaceIcon name="keyboard" />
          按键指南
        </button>
      </div>
    </form>
  );
}
