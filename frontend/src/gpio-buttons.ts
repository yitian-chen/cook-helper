import {useEffect, useRef} from 'react';

type ButtonAction = 'voice' | 'play_pause' | 'forward' | 'rewind';
type ButtonEvent = {action: ButtonAction; pressed: boolean};

const eventName = 'cook-gpio-button';

export function connectGpioButtons() {
  const source = new EventSource('/api/gpio/events');
  const cancelVoice = () => window.dispatchEvent(new CustomEvent(eventName, {detail:null}));
  source.onmessage = ({data}) => {
    // The desktop client and a development tab can share one GPIO stream.
    if (document.hidden || !document.hasFocus()) return;
    const detail: ButtonEvent = JSON.parse(data);
    window.dispatchEvent(new CustomEvent(eventName, {detail}));
  };
  source.onerror = cancelVoice;
  const visibilityChanged = () => {
    if (document.hidden) cancelVoice();
  };
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('blur', cancelVoice);
  return () => {
    source.close();
    document.removeEventListener('visibilitychange', visibilityChanged);
    window.removeEventListener('blur', cancelVoice);
  };
}

export function useGpioButtons(handler: (event: ButtonEvent | null) => void) {
  const current = useRef(handler);
  useEffect(() => { current.current = handler; }, [handler]);
  useEffect(() => {
    const listener = (event: Event) => current.current((event as CustomEvent<ButtonEvent | null>).detail);
    window.addEventListener(eventName, listener);
    return () => window.removeEventListener(eventName, listener);
  }, []);
}
