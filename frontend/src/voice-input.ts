export type VoicePhase = 'idle' | 'starting' | 'listening' | 'transcribing';

type Recognition = {
  lang: string;
  onresult: ((event: {resultIndex: number; results: SpeechRecognitionResultList}) => void) | null;
  onerror: ((event: {error: string}) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

const speechErrors: Record<string, string> = {
  'not-allowed': '请在浏览器中允许麦克风访问，或直接输入文字。',
  'service-not-allowed': '浏览器限制了语音输入，可以直接输入文字。',
  'audio-capture': '未检测到可用的麦克风。',
  'no-speech': '没有听清，可以再试一次。',
  'network': '语音识别服务暂时无法连接，请重试或直接输入文字。',
  'language-not-supported': '当前语音服务不支持中文识别，可以直接输入文字。',
};

export function recognizeVoice(signal: AbortSignal, onListening: (stop: () => void) => void) {
  return recognizeInBrowser(signal, onListening);
}

function recognizeInBrowser(signal: AbortSignal, onListening: (stop: () => void) => void, ignoreSilence = false) {
  if (signal.aborted) throw new DOMException('Cancelled', 'AbortError');
  const browser = window as SpeechWindow;
  const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    throw new Error('当前浏览器不支持语音输入，可以直接输入文字。');
  }

  return new Promise<string>((resolve, reject) => {
    const recognition = new SpeechRecognition();
    const phrases: string[] = [];
    const abort = () => {
      cleanup();
      try {
        recognition.abort();
      } catch {
        // Some browsers may already have stopped the microphone.
      }
      reject(new DOMException('Cancelled', 'AbortError'));
    };
    const cleanup = () => {
      signal.removeEventListener('abort', abort);
      recognition.onresult = recognition.onerror = recognition.onend = null;
    };
    recognition.lang = 'zh-CN';
    recognition.onresult = event => {
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const result = event.results[index];
        if (result.isFinal) phrases.push(result[0].transcript.trim());
      }
    };
    recognition.onerror = ({error}) => {
      cleanup();
      if (ignoreSilence && error === 'no-speech') {
        resolve('');
        return;
      }
      reject(new Error(speechErrors[error] ?? '语音输入暂时不可用，可以直接输入文字。'));
    };
    recognition.onend = () => {
      cleanup();
      resolve(phrases.join(' '));
    };
    try {
      recognition.start();
      signal.addEventListener('abort', abort, {once:true});
      onListening(() => recognition.stop());
    } catch {
      cleanup();
      reject(new Error('无法启动语音输入，请检查麦克风权限。'));
    }
  });
}

export async function listenForVoiceCommands(signal: AbortSignal, onListening: () => void, onText: (text: string) => void) {
  while (!signal.aborted) {
    const text = await recognizeInBrowser(signal, onListening, true);
    if (signal.aborted) return;
    if (text.trim()) onText(text);
    // Back off if the recognizer ends immediately without hearing anything.
    if (!text.trim()) await new Promise(resolve => setTimeout(resolve, 300));
  }
}
