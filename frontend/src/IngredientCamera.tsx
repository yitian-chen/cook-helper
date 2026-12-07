import {useEffect, useRef, useState} from 'react';

function cameraError(error: unknown) {
  if (error instanceof Error) {
    if (error.name === 'NotAllowedError') return '请在浏览器中允许此页面访问摄像头，再重试。';
    if (error.name === 'NotFoundError') return '未检测到摄像头，请检查连接后重试。';
    if (error.name === 'NotReadableError') return '摄像头无法打开，请关闭正在使用摄像头的其他页面或程序。';
  }
  return '摄像头暂时无法启动，请重试。';
}

export default function IngredientCamera({onClose,onPhoto}: {
  onClose: () => void;
  onPhoto: (photo: File) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [attempt,setAttempt] = useState(0);
  const [error,setError] = useState('');
  const [ready,setReady] = useState(false);
  const [capturing,setCapturing] = useState(false);
  const [photo,setPhoto] = useState<File|null>(null);
  const [preview,setPreview] = useState('');
  const active = useRef(false);

  useEffect(() => {
    active.current = true;
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!photo) {
      setPreview('');
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | undefined;
    const element = video.current;
    setReady(false);
    setError('');
    async function start() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('此页面无法访问摄像头，请在树莓派上用本机地址或 HTTPS 打开。');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio:false, video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}},
        });
        if (cancelled || !element) {
          stream.getTracks().forEach(track => track.stop());
          return;
        }
        for (const track of stream.getVideoTracks()) {
          track.onended = () => {
            setReady(false);
            setError('摄像头已断开，请检查连接后重试。');
          };
        }
        element.srcObject = stream;
        await element.play();
        if (!cancelled) setReady(true);
      } catch (cause) {
        stream?.getTracks().forEach(track => track.stop());
        if (!cancelled) setError(cameraError(cause));
      }
    }
    queueMicrotask(() => { if (!cancelled) void start(); });
    return () => {
      cancelled = true;
      stream?.getTracks().forEach(track => track.stop());
      if (element) element.srcObject = null;
    };
  }, [attempt]);

  function capture() {
    const frame = video.current;
    if (!frame?.videoWidth || capturing) return;
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 1600 / Math.max(frame.videoWidth, frame.videoHeight));
    canvas.width = Math.round(frame.videoWidth * scale);
    canvas.height = Math.round(frame.videoHeight * scale);
    const context = canvas.getContext('2d');
    if (!context) {
      setError('拍照失败，请重试。');
      return;
    }
    setCapturing(true);
    context.drawImage(frame,0,0,canvas.width,canvas.height);
    canvas.toBlob(blob => {
      if (!active.current) return;
      setCapturing(false);
      if (!blob) {
        setError('拍照失败，请重试。');
        return;
      }
      setPhoto(new File([blob],'食材照片.jpg',{type:'image/jpeg'}));
    },'image/jpeg',0.9);
  }

  return <dialog ref={dialog} className="ingredient-camera" aria-labelledby="ingredient-camera-title" onClose={onClose}>
    <div className="bar">
      <h2 id="ingredient-camera-title">拍摄食材</h2>
      <button type="button" className="close" onClick={() => dialog.current?.close()}>关闭</button>
    </div>
    <div className="ingredient-camera-frame">
      <video ref={video} muted playsInline hidden={!!preview} aria-label="取景画面"/>
      {preview&&<img src={preview} alt="拍摄的食材照片"/>}
    </div>
    {error?<p role="alert">{error}</p>:!ready&&!photo&&<p role="status">正在打开摄像头…</p>}
    <div className="stage-actions">
      {photo?<>
        <button type="button" onClick={() => setPhoto(null)}>重拍</button>
        <button type="button" className="primary" onClick={() => onPhoto(photo)}>确认上传</button>
      </>:<>
        {error&&!ready&&<button type="button" onClick={() => setAttempt(attempt+1)}>重试</button>}
        <button type="button" className="primary" disabled={!ready||capturing} onClick={capture}>拍一张</button>
      </>}
    </div>
  </dialog>;
}
