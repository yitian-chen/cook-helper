export type SpeechOutputStatus = {
  configured: boolean;
  provider: 'disabled' | 'voice_service' | string;
  state: 'disabled' | 'idle' | 'queued' | 'speaking' | 'error';
  request_id: string | null;
};

export async function speechOutputStatus(): Promise<SpeechOutputStatus> {
  const response = await fetch('/api/voice/speak/status');
  if (!response.ok) throw new Error('无法读取语音播报状态');
  return response.json();
}

/** Queue speech without waiting for synthesis or playback to finish. */
export async function speakText(text: string, messageId?: string): Promise<boolean> {
  const value = text.trim();
  if (!value) return false;
  const response = await fetch('/api/voice/speak', {
    method: 'POST',
    headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({text: value, message_id: messageId, interrupt: true}),
  });
  if (response.status === 503) return false;
  if (!response.ok) throw new Error('语音播报请求失败');
  return true;
}

export async function stopSpeech(): Promise<void> {
  await fetch('/api/voice/speak/stop', {method: 'POST'});
}
