import WorkspaceIcon from './WorkspaceIcon';

export function Counter({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
}) {
  return (
    <div className="counter">
      <span>{label}</span>
      <div role="group" aria-label={label}>
        <button type="button" aria-label={'减少' + label} disabled={value <= min} onClick={() => onChange(value - 1)}>
          <WorkspaceIcon name="minus" />
        </button>
        <output aria-label={label}>{value}</output>
        <button type="button" aria-label={'增加' + label} disabled={value >= max} onClick={() => onChange(value + 1)}>
          <WorkspaceIcon name="plus" />
        </button>
      </div>
    </div>
  );
}

export function CloseButton({onClose}: {onClose: () => void}) {
  return (
    <button type="button" className="close" aria-label="关闭" onClick={onClose}>
      <WorkspaceIcon name="close" />
    </button>
  );
}

export function ButtonGuide() {
  return (
    <div className="key-guide">
      <section>
        <strong>
          <WorkspaceIcon name="mic" />
          按住语音键
        </strong>
        <p>说完松开，识别结果会填入输入框。确认后点发送。</p>
      </section>
      <section>
        <strong>
          <WorkspaceIcon name="play" />
          看视频时
        </strong>
        <p>按住语音键说“上一步”或“下一步”，松开跳转章节。</p>
        <div className="key-row">
          <kbd>播放 / 暂停</kbd>
          <kbd>快退 15 秒</kbd>
          <kbd>快进 15 秒</kbd>
        </div>
      </section>
      <section>
        <strong>
          <WorkspaceIcon name="camera" />
          用手势控制视频
        </strong>
        <p>张开手掌播放，握拳暂停。捏合拇指和食指，至少再伸直一根手指，左右移动调整进度。</p>
      </section>
    </div>
  );
}
