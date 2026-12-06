import {useEffect, useRef, useState} from 'react';
import {listenForVoiceCommands} from './voice-input';

export default function TutorialVoiceControl({disabled, onTranscript}: {
  disabled: boolean;
  onTranscript: (text: string) => string;
}) {
  const [status, setStatus] = useState('正在等待视频加载…');
  const [notice, setNotice] = useState('');
  const handleTranscript = useRef(onTranscript);
  useEffect(() => { handleTranscript.current = onTranscript; }, [onTranscript]);

  useEffect(() => {
    if (disabled) return;
    const controller = new AbortController();
    const {signal} = controller;
    setStatus('正在启动麦克风…');
    setNotice('');
    listenForVoiceCommands(
      signal,
      () => { if (!signal.aborted) setStatus('语音监听中，说「上一步」或「下一步」。'); },
      text => {
        const result = handleTranscript.current(text);
        if (result) setNotice(result);
      },
    ).catch(error => {
      if (signal.aborted) return;
      setStatus('语音监听未开启');
      setNotice(error instanceof Error ? error.message : '语音跳转暂时不可用。');
    });
    return () => controller.abort();
  }, [disabled]);

  return <div className="tutorial-voice">
    <p className="tutorial-voice-status">{status}</p>
    <p className="tutorial-voice-status" role="status">{notice}</p>
  </div>;
}
