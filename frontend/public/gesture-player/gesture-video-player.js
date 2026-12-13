// Gesture Video Player - Complete vanilla ES module
// MediaPipe hand tracking with gesture controls for video playback
// Adapted from the supplied gesture-video-player for recipe tutorials.

// ============================================================================
// CONSTANTS - All tunable thresholds and configuration
// ============================================================================
export const CONSTANTS = {
  TUTORIAL_DETECT_HZ: 12,               // Keep recipe playback responsive on shared hardware
  MAX_DETECT_HZ: 30,                    // Maximum hand detection frequency (Hz)
  TUTORIAL_PINCH_ENTER: 0.40,
  TUTORIAL_PINCH_EXIT: 0.55,
  TUTORIAL_DRAG_THRESHOLD: 0.02,
  TUTORIAL_SEEK_INTERVAL_MS: 250,
  PINCH_ENTER: 0.30,                    // Pinch enter threshold as ratio of palm size
  PINCH_EXIT: 0.42,                     // Pinch exit threshold (hysteresis, 0.30 * 1.40)
  EMA_ALPHA: 0.35,                      // Exponential moving average for pinch midpoint
  SEEK_DEADZONE: 0.006,                 // Minimum X movement to register seek (normalized)
  DISCRETE_HOLD_MS: 150,                // Real dwell duration to trigger discrete gesture (ms)
  DISCRETE_COOLDOWN_MS: 700,            // Cooldown between discrete gestures (ms)
  PINCH_EXIT_GRACE_MS: 280,             // Ignore discrete gestures after pinch ends (ms)
  NO_HAND_PINCH_EXIT_MS: 400,           // Exit pinch mode after no hand detected (ms)
  MIN_HANDEDNESS_SCORE: 0.7,            // Minimum confidence for discrete gestures only
  MIN_HAND_FRAME_HEIGHT: 0.08,          // Minimum hand height ratio to detect
  CONSECUTIVE_GESTURE_FRAMES: 4,        // Consecutive frames needed for gesture recognition
  FLICK_VELOCITY_THRESHOLD: 0.15,       // Minimum horizontal movement for flick
  FLICK_TIME_WINDOW_MS: 180,            // Time window for flick detection (ms)
  FLICK_SKIP_SEC: 10,                   // Seconds to skip with horizontal flick
  MAJORITY_WINDOW: 5,                   // Frames for gesture majority voting (unused, kept for compat)
  KEYBOARD_SEEK_SEC: 5,                 // Seconds to skip with arrow keys
  PLAYBACK_RATES: [0.5, 0.75, 1, 1.25, 1.5, 2], // Available playback rate notches
  PINCH_AXIS_THRESHOLD: 0.03,           // Movement threshold to lock axis
  HUD_MAX_PX: 200,                      // Maximum HUD canvas dimension (px)
  COACH_STORAGE_KEY: 'gep-coach-v1',    // LocalStorage key for coach dismissal
  MEDIAPIPE_CDN_BASE: new URL('./vendor/mediapipe/wasm', import.meta.url).href,
  MODEL_BASE_URL: new URL('./models/hand_landmarker.task', import.meta.url).href,
  SAMPLE_VIDEO_URL: 'demo.mp4'
};

// ============================================================================
// Shadow DOM Styles - Cinema device theme
// ============================================================================
const STYLES = `
:host {
  display: block;
  position: relative;
  width: 100%;
  max-width: 100%;
  background: #000;
  font-family: 'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
  color: #F4F1EA;
  line-height: 1.5;
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}

#gep-root {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 300px;
  background: #000;
  overflow: hidden;
}

.stage {
  position: relative;
  width: 100%;
  height: 100%;
  background: #000;
}

/* The tutorial video keeps its browser controls and keyboard shortcuts. */
:host([tutorial]) #gep-root { min-height: 0; }
:host([tutorial]) .controls,
:host([tutorial]) .coach,
:host([tutorial]) .enable-gate,
:host([tutorial]) .hud { display: none !important; }
video {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #000;
}

.controls {
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  background: linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.7) 80%, transparent 100%);
  padding: 12px 16px;
  display: flex;
  align-items: center;
  gap: 12px;
  z-index: 10;
  transition: opacity 280ms cubic-bezier(0.22, 1, 0.32, 1);
}

.controls.hide {
  opacity: 0;
  pointer-events: none;
}

.btn {
  background: rgba(244, 241, 234, 0.08);
  border: 1px solid rgba(244, 241, 234, 0.12);
  color: #F4F1EA;
  padding: 6px 12px;
  border-radius: 999px;
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  letter-spacing: 0.02em;
  transition: background 160ms cubic-bezier(0.22, 1, 0.32, 1),
              border-color 160ms cubic-bezier(0.22, 1, 0.32, 1),
              transform 160ms cubic-bezier(0.22, 1, 0.32, 1);
  white-space: nowrap;
}

.btn:hover {
  background: rgba(244, 241, 234, 0.12);
  border-color: rgba(244, 241, 234, 0.2);
}

.btn:active {
  transform: scale(0.96);
  transition-duration: 80ms;
}

.btn-icon {
  padding: 6px 8px;
  min-width: 32px;
}

.time-display {
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  color: #A39E94;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.seek-bar {
  flex: 1;
  height: 6px;
  background: rgba(244, 241, 234, 0.15);
  border-radius: 999px;
  cursor: pointer;
  position: relative;
  min-width: 80px;
}

.seek-progress {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  background: #D4A574;
  border-radius: 999px;
  transition: width 0.1s;
}

.volume-slider {
  width: 80px;
  height: 4px;
  background: rgba(244, 241, 234, 0.15);
  border-radius: 999px;
  cursor: pointer;
  position: relative;
}

.volume-fill {
  position: absolute;
  left: 0;
  top: 0;
  height: 100%;
  background: #F4F1EA;
  border-radius: 999px;
}

.hud {
  position: absolute;
  top: 12px;
  right: 12px;
  width: ${CONSTANTS.HUD_MAX_PX}px;
  height: ${CONSTANTS.HUD_MAX_PX}px;
  max-width: calc(40vw);
  max-height: calc(40vh);
  border: 2px solid #E24B4A;
  border-radius: 20px;
  background: rgba(18, 18, 20, 0.58);
  backdrop-filter: blur(22px) saturate(1.15);
  overflow: hidden;
  z-index: 20;
  display: none;
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
}

.hud.active {
  display: block;
}

.hud canvas {
  display: block;
  width: 100%;
  height: 100%;
  transform: scaleX(-1);
}

.hud-label {
  position: absolute;
  bottom: 8px;
  left: 8px;
  right: 8px;
  background: rgba(18, 18, 20, 0.85);
  backdrop-filter: blur(12px);
  color: #F4F1EA;
  font-size: 11px;
  font-weight: 500;
  padding: 6px 8px;
  border-radius: 8px;
  text-align: center;
  text-transform: uppercase;
  letter-spacing: 0.08em;
}

.coach {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  max-width: 600px;
  width: calc(100% - 40px);
  background: rgba(18, 18, 20, 0.95);
  backdrop-filter: blur(22px) saturate(1.15);
  border: 1px solid rgba(244, 241, 234, 0.12);
  border-radius: 20px;
  padding: 24px;
  z-index: 30;
  box-shadow: 0 16px 64px rgba(0, 0, 0, 0.6);
}

.coach-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 20px;
}

.coach-title {
  font-size: 18px;
  font-weight: 600;
  color: #F4F1EA;
  letter-spacing: 0.01em;
}

.coach-close {
  background: transparent;
  border: none;
  color: #A39E94;
  font-size: 24px;
  cursor: pointer;
  padding: 0;
  width: 32px;
  height: 32px;
  line-height: 1;
  border-radius: 999px;
  transition: background 160ms cubic-bezier(0.22, 1, 0.32, 1),
              color 160ms cubic-bezier(0.22, 1, 0.32, 1);
}

.coach-close:hover {
  background: rgba(244, 241, 234, 0.06);
  color: #F4F1EA;
}

.coach-close:active {
  transform: scale(0.92);
  transition-duration: 80ms;
}

.coach-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
  gap: 12px;
  margin-bottom: 16px;
}

.coach-card {
  background: rgba(244, 241, 234, 0.04);
  border: 1px solid rgba(244, 241, 234, 0.08);
  border-radius: 12px;
  padding: 12px;
  text-align: center;
  transition: background 160ms cubic-bezier(0.22, 1, 0.32, 1),
              border-color 160ms cubic-bezier(0.22, 1, 0.32, 1);
}

.coach-card:hover {
  background: rgba(244, 241, 234, 0.06);
  border-color: rgba(244, 241, 234, 0.12);
}

.coach-emoji {
  font-size: 32px;
  margin-bottom: 8px;
}

.coach-gesture {
  font-size: 12px;
  font-weight: 600;
  color: #F4F1EA;
  margin-bottom: 4px;
  letter-spacing: 0.02em;
}

.coach-action {
  font-size: 11px;
  color: #A39E94;
  letter-spacing: 0.01em;
}

.coach-footer {
  font-size: 12px;
  color: #A39E94;
  text-align: center;
  letter-spacing: 0.01em;
}

.enable-gate {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 60px;
  background: rgba(18, 18, 20, 0.95);
  backdrop-filter: blur(22px) saturate(1.15);
  border-top: 1px solid rgba(212, 165, 116, 0.3);
  display: flex;
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  z-index: 40;
  padding: 16px 20px;
  text-align: left;
  pointer-events: none;
  transition: opacity 280ms cubic-bezier(0.22, 1, 0.32, 1),
              transform 280ms cubic-bezier(0.22, 1, 0.32, 1);
}

.enable-gate.hidden {
  opacity: 0;
  transform: translateY(100%);
  pointer-events: none;
}

.enable-gate-title {
  font-size: 14px;
  font-weight: 600;
  margin-bottom: 4px;
  color: #F4F1EA;
  letter-spacing: 0.01em;
}

.enable-gate-text {
  font-size: 12px;
  color: #A39E94;
  line-height: 1.4;
  letter-spacing: 0.01em;
  margin: 0;
}

.enable-gate-btn {
  background: #D4A574;
  border: none;
  color: #09090B;
  font-size: 13px;
  font-weight: 600;
  padding: 10px 24px;
  border-radius: 999px;
  cursor: pointer;
  letter-spacing: 0.02em;
  transition: transform 160ms cubic-bezier(0.22, 1, 0.32, 1),
              box-shadow 160ms cubic-bezier(0.22, 1, 0.32, 1);
  pointer-events: auto;
  white-space: nowrap;
  flex-shrink: 0;
}

.enable-gate-btn:hover {
  transform: scale(1.02);
  box-shadow: 0 4px 16px rgba(212, 165, 116, 0.3);
}

.enable-gate-btn:active {
  transform: scale(0.98);
  transition-duration: 80ms;
}

.error-overlay {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  bottom: 0;
  background: rgba(0,0,0,0.9);
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  z-index: 50;
  padding: 20px;
  text-align: center;
}

.error-title {
  font-size: 18px;
  font-weight: 600;
  color: #E24B4A;
  margin-bottom: 8px;
  letter-spacing: 0.01em;
}

.error-message {
  color: #A39E94;
  max-width: 400px;
  letter-spacing: 0.01em;
}

.spinner {
  border: 3px solid rgba(212, 165, 116, 0.2);
  border-top-color: #D4A574;
  border-radius: 50%;
  width: 40px;
  height: 40px;
  animation: spin 1s linear infinite;
  margin-bottom: 12px;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

.hidden {
  display: none !important;
}
`;

// ============================================================================
// GestureVideoPlayer Custom Element
// ============================================================================
class GestureVideoPlayer extends HTMLElement {
  constructor() {
    super();
    this._shadow = this.attachShadow({ mode: 'closed' });

    // Core state
    this._video = null;
    this._slottedVideo = null;
    this._handLandmarker = null;
    this._cameraActive = false;
    this._cameraRequest = null;
    this._lifecycle = null;
    this._pinchStartTime = 0;
    this._tutorialSeekTarget = null;
    this._tutorialLastSeekTime = 0;
    this._tutorialPose = null;
    this._mediaStream = null;
    this._webcamVideo = null;
    this._rafId = null;
    this._lastDetectTime = 0;
    this._hudCanvas = null;
    this._hudCtx = null;

    // Gesture state
    this._gestureBuffer = [];
    this._lastDiscreteTime = 0;
    this._discreteHoldStart = null;
    this._discreteHoldGesture = null;
    this._consecutiveGestureCount = 0;
    this._lastConsecutiveGesture = null;
    this._isPinching = false;
    this._pinchExitTime = 0;
    this._pinchBaselineX = null;
    this._pinchBaselineY = null;
    this._pinchDominantAxis = null; // 'horizontal' or 'vertical'
    this._pinchAxisThreshold = 0.03; // Movement threshold to lock axis
    this._pinchMidpointX = null;
    this._pinchMidpointY = null;
    this._lastHandTime = Date.now();
    this._noPinchExitTimer = null;

    // Flick detection
    this._flickStartX = null;
    this._flickStartTime = null;

    this._root = null;
  }

  static get observedAttributes() {
    return ['src', 'poster', 'gestures', 'overlay', 'camera', 'max-hands', 'seek-sensitivity', 'model-base', 'theme'];
  }

  connectedCallback() {
    this._lifecycle = new AbortController();
    this._render();
    this._setupEventListeners();

    // Check for slotted video
    const slot = this._shadow.querySelector('slot[name="media"]');
    if (slot) {
      const assigned = slot.assignedElements();
      if (assigned.length > 0 && assigned[0].tagName === 'VIDEO') {
        this._slottedVideo = assigned[0];
        this._video = this._slottedVideo;
      }
    }

    // Create internal video if no slot
    if (!this._slottedVideo) {
      this._video = this._shadow.querySelector('video');
      const src = this.getAttribute('src') || CONSTANTS.SAMPLE_VIDEO_URL;
      this._video.src = src;
      if (this.getAttribute('poster')) {
        this._video.poster = this.getAttribute('poster');
      }
    }

    // Attach video listeners now that this._video is set
    this._attachVideoListeners();

    this._updateUI();

    // Dispatch ready event
    setTimeout(() => {
      this.dispatchEvent(new CustomEvent('gep-ready', {
        composed: true,
        detail: { element: this }
      }));
    }, 0);
  }

  disconnectedCallback() {
    this.destroy();
  }

  attributeChangedCallback(name, oldValue, newValue) {
    if (oldValue === newValue) return;

    if (name === 'src' && this._video && !this._slottedVideo) {
      this._video.src = newValue || CONSTANTS.SAMPLE_VIDEO_URL;
    } else if (name === 'poster' && this._video && !this._slottedVideo) {
      this._video.poster = newValue || '';
    } else if (name === 'camera' && this._root) {
      // Auto-enable camera if attribute present
      if (newValue !== null && !this._cameraActive) {
        const gate = this._shadow.querySelector('.enable-gate');
        if (gate && !gate.classList.contains('hidden')) {
          // Still showing gate, don't auto-enable
        }
      }
    }
  }

  _render() {
    const style = document.createElement('style');
    style.textContent = STYLES;

    const root = document.createElement('div');
    root.id = 'gep-root';

    root.innerHTML = `
      <div class="stage">
        <slot name="media">
          <video playsinline crossorigin="anonymous" preload="metadata"></video>
        </slot>

        <div class="controls">
          <button class="btn btn-icon" data-action="play-pause">▶</button>
          <span class="time-display"><span class="time-current">0:00</span> / <span class="time-duration">0:00</span></span>
          <div class="seek-bar" data-action="seek">
            <div class="seek-progress"></div>
          </div>
          <button class="btn" data-action="speed">1x</button>
          <div class="volume-slider" data-action="volume">
            <div class="volume-fill"></div>
          </div>
          <button class="btn btn-icon" data-action="mute">🔊</button>
          <button class="btn btn-icon" data-action="fullscreen">⛶</button>
          <button class="btn" data-action="gestures">Gestures</button>
        </div>

        <div class="hud">
          <canvas width="200" height="200"></canvas>
          <div class="hud-label">No hand</div>
        </div>

        <div class="coach hidden">
          <div class="coach-header">
            <div class="coach-title">Gesture Controls</div>
            <button class="coach-close">&times;</button>
          </div>
          <div class="coach-grid">
            <div class="coach-card">
              <div class="coach-emoji">✋</div>
              <div class="coach-gesture">Open Palm</div>
              <div class="coach-action">Hold flat hand. Toggle play/pause.</div>
            </div>
            <div class="coach-card">
              <div class="coach-emoji">✊</div>
              <div class="coach-gesture">Fist</div>
              <div class="coach-action">Rest / cancel. No action.</div>
            </div>
            <div class="coach-card">
              <div class="coach-emoji">👉</div>
              <div class="coach-gesture">Flick Right</div>
              <div class="coach-action">Quick swipe right. Skip +10s.</div>
            </div>
            <div class="coach-card">
              <div class="coach-emoji">👈</div>
              <div class="coach-gesture">Flick Left</div>
              <div class="coach-action">Quick swipe left. Skip -10s.</div>
            </div>
            <div class="coach-card">
              <div class="coach-emoji">🤏↔️</div>
              <div class="coach-gesture">Pinch + Left/Right</div>
              <div class="coach-action">Thumb to index, fingers up, then move. Left = start, right = end.</div>
            </div>
            <div class="coach-card">
              <div class="coach-emoji">🤏↕️</div>
              <div class="coach-gesture">Pinch + Up/Down</div>
              <div class="coach-action">Same pinch, move vertically. Higher = louder.</div>
            </div>
          </div>
          <div class="coach-footer">
            Hold palm still ~half a second. Speed control is the 1x button. Pinch needs fingers extended.
          </div>
        </div>

        <div class="enable-gate">
          <div>
            <div class="enable-gate-title">Hand Control Available</div>
            <div class="enable-gate-text">
              Enable, then hold a pose or pinch and move. Camera stays on this device.
            </div>
          </div>
          <button class="enable-gate-btn">Enable</button>
        </div>
      </div>
    `;

    this._shadow.replaceChildren(style, root);
    this._root = root;
  }

  _attachVideoListeners() {
    if (!this._video || !this._root) return;

    const root = this._root;
    const options = { signal: this._lifecycle.signal };

    // Time update
    const updateTime = () => {
      if (!this._video) return;
      const current = this._formatTime(this._video.currentTime);
      const duration = this._formatTime(this._video.duration || 0);
      const progress = (this._video.currentTime / this._video.duration) * 100 || 0;

      const timeCurrentEl = root.querySelector('.time-current');
      const timeDurationEl = root.querySelector('.time-duration');
      const seekProgress = root.querySelector('.seek-progress');

      if (timeCurrentEl) timeCurrentEl.textContent = current;
      if (timeDurationEl) timeDurationEl.textContent = duration;
      if (seekProgress) seekProgress.style.width = `${progress}%`;
    };

    this._video.addEventListener('timeupdate', updateTime, options);
    this._video.addEventListener('durationchange', updateTime, options);
    this._video.addEventListener('loadedmetadata', updateTime, options);

    // Play/pause button toggle
    this._video.addEventListener('play', () => {
      const btn = root.querySelector('[data-action="play-pause"]');
      if (btn) btn.textContent = '⏸';

      // Hide enable gate after first successful play if gestures not active
      if (!this._cameraActive) {
        const gate = root.querySelector('.enable-gate');
        if (gate && !gate.classList.contains('hidden')) {
          setTimeout(() => gate.classList.add('hidden'), 500);
        }
      }
    }, options);

    this._video.addEventListener('pause', () => {
      const btn = root.querySelector('[data-action="play-pause"]');
      if (btn) btn.textContent = '▶';
    }, options);

    // Volume
    this._video.addEventListener('volumechange', () => {
      if (!this._video) return;
      const fill = root.querySelector('.volume-fill');
      const muteBtn = root.querySelector('[data-action="mute"]');
      if (fill) fill.style.width = `${this._video.volume * 100}%`;
      if (muteBtn) muteBtn.textContent = this._video.muted ? '🔇' : '🔊';
    }, options);
  }

  _setupEventListeners() {
    const root = this._root;
    const options = { signal: this._lifecycle.signal };

    // Control button listeners
    root.addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;

      const action = target.dataset.action;

      switch (action) {
        case 'play-pause':
          this._togglePlayPause();
          break;
        case 'mute':
          this._toggleMute();
          break;
        case 'fullscreen':
          this._toggleFullscreen();
          break;
        case 'gestures':
          this._toggleCoach();
          break;
        case 'speed':
          this._cycleSpeed();
          break;
      }
    });

    // Seek bar
    const seekBar = root.querySelector('.seek-bar');
    if (seekBar) {
      seekBar.addEventListener('click', (e) => {
        if (!this._video) return;
        const rect = seekBar.getBoundingClientRect();
        const percent = (e.clientX - rect.left) / rect.width;
        this._video.currentTime = percent * this._video.duration;
      });
    }

    // Volume slider
    const volumeSlider = root.querySelector('.volume-slider');
    if (volumeSlider) {
      volumeSlider.addEventListener('click', (e) => {
        if (!this._video) return;
        const rect = volumeSlider.getBoundingClientRect();
        const percent = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        this._video.volume = percent;
        this._video.muted = false;
      });
    }

    // Enable gate
    const enableBtn = root.querySelector('.enable-gate-btn');
    if (enableBtn) {
      enableBtn.addEventListener('click', () => {
        this.enableCamera();
      });
    }

    // Coach close
    const coachClose = root.querySelector('.coach-close');
    if (coachClose) {
      coachClose.addEventListener('click', () => {
        this._toggleCoach();
      });
    }

    // Keyboard shortcuts (only when focused inside component)
    this._shadow.addEventListener('keydown', (e) => {
      if (!this._video || this.hasAttribute('tutorial')) return;

      switch (e.key) {
        case ' ':
          e.preventDefault();
          this._togglePlayPause();
          break;
        case 'ArrowLeft':
          e.preventDefault();
          this._video.currentTime = Math.max(0, this._video.currentTime - CONSTANTS.KEYBOARD_SEEK_SEC);
          break;
        case 'ArrowRight':
          e.preventDefault();
          this._video.currentTime = Math.min(this._video.duration, this._video.currentTime + CONSTANTS.KEYBOARD_SEEK_SEC);
          break;
        case 'ArrowUp':
          e.preventDefault();
          this._video.volume = Math.min(1, this._video.volume + 0.1);
          this._video.muted = false;
          break;
        case 'ArrowDown':
          e.preventDefault();
          this._video.volume = Math.max(0, this._video.volume - 0.1);
          break;
        case 'm':
          e.preventDefault();
          this._toggleMute();
          break;
        case 'f':
          e.preventDefault();
          this._toggleFullscreen();
          break;
      }
    }, options);

    // Pause detection engine when tab hidden or offscreen
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this._rafId) {
        this._pauseDetection();
      } else if (!document.hidden && this._cameraActive) {
        this._resumeDetection();
      }
    }, options);

    // Stop tracks on pagehide
    window.addEventListener('pagehide', () => {
      this.disableCamera();
    }, options);
  }

  _formatTime(seconds) {
    if (!isFinite(seconds)) return '0:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  }

  _togglePlayPause() {
    if (!this._video) return;
    if (this._video.paused) {
      this._video.play();
    } else {
      this._video.pause();
    }
  }

  _toggleMute() {
    if (!this._video) return;
    this._video.muted = !this._video.muted;
  }

  _toggleFullscreen() {
    if (!document.fullscreenElement) {
      this.requestFullscreen();
    } else {
      document.exitFullscreen();
    }
  }

  _cycleSpeed() {
    if (!this._video) return;
    const speeds = [0.5, 1, 1.25, 1.5, 2];
    const current = this._video.playbackRate;
    const currentIndex = speeds.indexOf(current);
    const nextIndex = (currentIndex + 1) % speeds.length;
    this._video.playbackRate = speeds[nextIndex];

    const btn = this._root.querySelector('[data-action="speed"]');
    if (btn) btn.textContent = `${speeds[nextIndex]}x`;
  }

  _changePlaybackRate(direction) {
    if (!this._video) return;
    const rates = CONSTANTS.PLAYBACK_RATES;
    const current = this._video.playbackRate;

    // Find closest rate index
    let currentIndex = rates.findIndex(r => Math.abs(r - current) < 0.01);
    if (currentIndex === -1) {
      // Find nearest rate
      currentIndex = rates.reduce((nearest, rate, index) => {
        return Math.abs(rate - current) < Math.abs(rates[nearest] - current) ? index : nearest;
      }, 0);
    }

    // Move to next/prev rate (clamped)
    const newIndex = Math.max(0, Math.min(rates.length - 1, currentIndex + direction));
    this._video.playbackRate = rates[newIndex];

    const btn = this._root.querySelector('[data-action="speed"]');
    if (btn) btn.textContent = `${rates[newIndex]}x`;
  }

  _toggleCoach() {
    const coach = this._root.querySelector('.coach');
    if (!coach) return;

    if (coach.classList.contains('hidden')) {
      coach.classList.remove('hidden');

      // Also show enable gate if gestures not active
      if (!this._cameraActive) {
        const gate = this._root.querySelector('.enable-gate');
        if (gate) gate.classList.remove('hidden');
      }
    } else {
      coach.classList.add('hidden');
      // Store dismissal
      try {
        localStorage.setItem(CONSTANTS.COACH_STORAGE_KEY, Date.now().toString());
      } catch (e) {
        // Ignore storage errors
      }
    }
  }

  _updateUI() {
    // Update speed button
    const speedBtn = this._root?.querySelector('[data-action="speed"]');
    if (speedBtn && this._video) {
      speedBtn.textContent = `${this._video.playbackRate}x`;
    }
  }

  async enableCamera() {
    if (this._cameraActive) return true;
    if (this._cameraRequest || !this.isConnected) return false;

    const request = {};
    this._cameraRequest = request;
    const current = () => this._cameraRequest === request && this.isConnected;
    const gate = this._shadow.querySelector('.enable-gate');
    let model = null;
    let stream = null;
    try {
      if (gate) gate.textContent = 'Loading hand tracking…';
      model = await this._createHandLandmarker();
      if (!current()) return false;

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new DOMException('Camera access requires HTTPS or localhost', 'NotSupportedError');
      }
      stream = await navigator.mediaDevices.getUserMedia({
        video: {width: {ideal: 640}, height: {ideal: 480}, facingMode: 'user'},
        audio: false
      });
      if (!current()) return false;
      this._mediaStream = stream;

      const webcam = document.createElement('video');
      webcam.muted = true;
      webcam.autoplay = true;
      webcam.playsInline = true;
      webcam.srcObject = stream;
      this._webcamVideo = webcam;
      await webcam.play();
      if (!current()) return false;

      if (!this.hasAttribute('tutorial')) {
        const hud = this._shadow.querySelector('.hud');
        this._hudCanvas = hud.querySelector('canvas');
        this._hudCtx = this._hudCanvas.getContext('2d');
        hud.classList.add('active');
      }
      if (gate) gate.classList.add('hidden');

      this._handLandmarker = model;
      model = null;
      stream = null;
      this._cameraActive = true;
      this._startDetection();
      this.dispatchEvent(new CustomEvent('gep-camera-on', {composed: true}));
      return true;
    } catch (error) {
      if (current()) {
        this.disableCamera();
        if (!this.hasAttribute('tutorial')) {
          this._showError('CAMERA_ERROR', 'Could not start hand tracking or access the camera.');
        }
        this.dispatchEvent(new CustomEvent('gep-error', {
          composed: true,
          detail: {code: 'CAMERA_ERROR', name: error.name}
        }));
      }
      return false;
    } finally {
      // Permission dialogs and model creation can resolve after this player is closed.
      stream?.getTracks().forEach(track => track.stop());
      model?.close();
      if (this._cameraRequest === request) this._cameraRequest = null;
    }
  }

  async _createHandLandmarker() {
    const {HandLandmarker, FilesetResolver} = await import('./vendor/mediapipe/vision_bundle.mjs');
    const vision = await FilesetResolver.forVisionTasks(CONSTANTS.MEDIAPIPE_CDN_BASE);
    const modelAssetPath = this.getAttribute('model-base') || CONSTANTS.MODEL_BASE_URL;
    const options = {
      runningMode: 'VIDEO',
      numHands: parseInt(this.getAttribute('max-hands') || '1', 10),
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5
    };
    try {
      return await HandLandmarker.createFromOptions(vision, {
        ...options, baseOptions: {modelAssetPath, delegate: 'GPU'}
      });
    } catch {
      return HandLandmarker.createFromOptions(vision, {
        ...options, baseOptions: {modelAssetPath, delegate: 'CPU'}
      });
    }
  }

  _startDetection() {
    const frequency = this.hasAttribute('tutorial') ? CONSTANTS.TUTORIAL_DETECT_HZ : CONSTANTS.MAX_DETECT_HZ;
    const interval = 1000 / frequency;
    const detect = () => {
      if (!this._cameraActive || !this._webcamVideo) {
        this._rafId = null;
        return;
      }

      const now = performance.now();
      const elapsed = now - this._lastDetectTime;

      if (elapsed >= interval) {
        this._detectHands();
        this._lastDetectTime = now;
      }

      this._rafId = requestAnimationFrame(detect);
    };

    detect();
  }

  _pauseDetection() {
    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _resumeDetection() {
    if (!this._rafId && this._cameraActive) {
      this._startDetection();
    }
  }

  _detectHands() {
    if (!this._handLandmarker || !this._webcamVideo) return;

    try {
      const results = this._handLandmarker.detectForVideo(
        this._webcamVideo,
        performance.now()
      );

      this._processResults(results);
      if (this._hudCtx) this._renderHUD(results);

    } catch (err) {
      console.error('Detection error:', err);
    }
  }

  _processResults(results) {
    const now = Date.now();

    if (!results.landmarks || results.landmarks.length === 0) {
      // No hands detected - reset pinch state after timeout
      const timeSinceHand = now - this._lastHandTime;
      if (timeSinceHand > CONSTANTS.NO_HAND_PINCH_EXIT_MS) {
        if (this._isPinching) {
          if (this.hasAttribute('tutorial')) this._endTutorialSeek();
          this._isPinching = false;
          this._pinchExitTime = now;
        }
        this._pinchDominantAxis = null;
        this._pinchBaselineX = null;
        this._pinchBaselineY = null;
        this._pinchMidpointX = null;
        this._pinchMidpointY = null;
      }
      this._tutorialPose = null;
      this._consecutiveGestureCount = 0;
      this._lastConsecutiveGesture = null;
      this._discreteHoldStart = null;
      this._discreteHoldGesture = null;
      // Reset flick tracking
      this._flickStartX = null;
      this._flickStartTime = null;
      return;
    }

    this._lastHandTime = now;
    const tutorial = this.hasAttribute('tutorial');

    // Process each hand (take first valid pinch)
    for (let i = 0; i < results.landmarks.length; i++) {
      const landmarks = results.landmarks[i];
      const handedness = results.handednesses?.[i]?.[0];

      // Check hand size (filter out distant/tiny hands)
      const wrist = landmarks[0];
      const middleMCP = landmarks[9];
      const palmSize = Math.hypot(middleMCP.x - wrist.x, middleMCP.y - wrist.y);

      const handHeight = Math.max(...landmarks.map(l => l.y)) - Math.min(...landmarks.map(l => l.y));
      if (handHeight < CONSTANTS.MIN_HAND_FRAME_HEIGHT) continue;

      // Get finger states
      const fingers = this._getFingerStates(landmarks);
      const isFist = fingers.every(f => !f);

      // Always process pinch (regardless of handedness score)
      const thumb = landmarks[4];
      const index = landmarks[8];
      const pinchDist = Math.hypot(index.x - thumb.x, index.y - thumb.y);

      // icaro Safe Mode: pinch enter only if middle+ring+pinky extended
      const middleExtended = fingers[2];
      const ringExtended = fingers[3];
      const pinkyExtended = fingers[4];
      const safeModePinchOK = middleExtended && ringExtended && pinkyExtended;

      // Check the shape of a finger relative to its joints. Unlike screen Y,
      // this still works when a user turns their wrist while dragging.
      const canPinch = tutorial
        ? [9,13,17].some(start => this._isFingerStraight(landmarks, start))
        : safeModePinchOK;
      const enterThreshold = tutorial ? CONSTANTS.TUTORIAL_PINCH_ENTER : CONSTANTS.PINCH_ENTER;
      const exitThreshold = tutorial ? CONSTANTS.TUTORIAL_PINCH_EXIT : CONSTANTS.PINCH_EXIT;
      const shouldEnterPinch = !this._isPinching && canPinch && pinchDist < enterThreshold * palmSize;
      const shouldExitPinch = this._isPinching && pinchDist > exitThreshold * palmSize;
      const controlX = tutorial ? 1 - (thumb.x + index.x) / 2 : index.x;
      const controlY = tutorial ? 1 - (thumb.y + index.y) / 2 : 1 - index.y;

      if (shouldEnterPinch) {
        // Pinch start - record baseline
        this._isPinching = true;
        this._pinchBaselineX = controlX;
        this._pinchStartTime = this._video?.currentTime ?? 0;
        if (tutorial) {
          this._tutorialSeekTarget = null;
          this._tutorialLastSeekTime = 0;
          this._reportTutorialSeek(this._pinchStartTime);
        }
        this._tutorialPose = null;
        this._pinchBaselineY = controlY;
        this._pinchDominantAxis = null;
        this._pinchMidpointX = controlX;
        this._pinchMidpointY = controlY;

        // Reset flick tracking when entering pinch
        this._flickStartX = null;
        this._flickStartTime = null;
      } else if (shouldExitPinch) {
        // Pinch ended
        if (tutorial) this._endTutorialSeek();
        this._isPinching = false;
        this._pinchExitTime = now;
        this._pinchDominantAxis = null;
        this._pinchBaselineX = null;
        this._pinchBaselineY = null;
        this._pinchMidpointX = null;
        this._pinchMidpointY = null;
      } else if (this._isPinching) {
        // Continue pinch - smooth midpoint with EMA
        this._pinchMidpointX = CONSTANTS.EMA_ALPHA * controlX + (1 - CONSTANTS.EMA_ALPHA) * this._pinchMidpointX;
        this._pinchMidpointY = CONSTANTS.EMA_ALPHA * controlY + (1 - CONSTANTS.EMA_ALPHA) * this._pinchMidpointY;

        // Axis-based control with smoothed midpoint
        this._handleAxisPinch(this._pinchMidpointX, this._pinchMidpointY);
      }

      // Detect flick (only if not pinching AND outside grace period)
      const timeSincePinchExit = now - this._pinchExitTime;
      const canDetectFlick = !this._isPinching && timeSincePinchExit > CONSTANTS.PINCH_EXIT_GRACE_MS;

      if (canDetectFlick && !tutorial) {
        this._detectFlick(landmarks, now);
      } else {
        // Reset flick tracking during pinch or grace
        this._flickStartX = null;
        this._flickStartTime = null;
      }

      // Detect discrete gestures (only if not pinching AND outside grace period AND handedness OK)
      const canRunDiscrete = !this._isPinching &&
                            timeSincePinchExit > CONSTANTS.PINCH_EXIT_GRACE_MS &&
                            handedness &&
                            handedness.score >= CONSTANTS.MIN_HANDEDNESS_SCORE;

      if (canRunDiscrete) {
        if (tutorial) {
          this._detectTutorialPose(fingers, isFist, now);
        } else {
          this._detectDiscreteGestures(landmarks, fingers, isFist);
        }
      }

      // Only process first hand
      break;
    }
  }

  _detectTutorialPose(fingers, isFist, now) {
    const pose = isFist ? 'pause' : fingers.every(Boolean) ? 'play' : null;
    if (pose !== this._tutorialPose) {
      this._tutorialPose = pose;
      this._discreteHoldStart = now;
      this._discreteHoldGesture = null;
    }
    if (!pose || pose === this._discreteHoldGesture ||
        now - this._discreteHoldStart < CONSTANTS.DISCRETE_HOLD_MS) return;

    this._discreteHoldGesture = pose;
    if (pose === 'pause') {
      this._video?.pause();
    } else {
      this._video?.play().catch(() => {
        this.dispatchEvent(new CustomEvent('gep-error', {
          composed: true, detail: {code: 'PLAY_BLOCKED'}
        }));
      });
    }
  }

  _isFingerStraight(landmarks, start) {
    const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const [base, joint, knuckle, tip] = landmarks.slice(start, start + 4);
    const length = distance(base, joint) + distance(joint, knuckle) + distance(knuckle, tip);
    return length > 0 && distance(base, tip) >= length * 0.82;
  }

  _reportTutorialSeek(time) {
    this.dispatchEvent(new CustomEvent('gep-scrub', {composed:true, detail:{time}}));
  }

  _endTutorialSeek() {
    if (this._tutorialSeekTarget !== null && this._video &&
        Math.abs(this._video.currentTime - this._tutorialSeekTarget) >= 0.25) {
      this._video.currentTime = this._tutorialSeekTarget;
    }
    this._tutorialSeekTarget = null;
    this._reportTutorialSeek(null);
  }

  _seekTutorial(x, y) {
    if (!Number.isFinite(this._video.duration)) return;
    const delta = x - this._pinchBaselineX;
    if (!this._pinchDominantAxis) {
      if (Math.abs(delta) < CONSTANTS.TUTORIAL_DRAG_THRESHOLD ||
          Math.abs(delta) < Math.abs(y - this._pinchBaselineY) / 2) return;
      this._pinchDominantAxis = 'horizontal';
    }
    const target = this._pinchStartTime + delta * Math.min(this._video.duration, 300);
    this._tutorialSeekTarget = Math.max(0, Math.min(this._video.duration, target));
    this._reportTutorialSeek(this._tutorialSeekTarget);

    const now = performance.now();
    if (!this._video.seeking && now - this._tutorialLastSeekTime >= CONSTANTS.TUTORIAL_SEEK_INTERVAL_MS &&
        Math.abs(this._video.currentTime - this._tutorialSeekTarget) >= 0.25) {
      this._video.currentTime = this._tutorialSeekTarget;
      this._tutorialLastSeekTime = now;
    }
  }

  _handleAxisPinch(x, y) {
    if (!this._video) return;
    if (this.hasAttribute('tutorial')) {
      this._seekTutorial(x, y);
      return;
    }

    // Calculate deltas from baseline
    const deltaX = Math.abs(x - this._pinchBaselineX);
    const deltaY = Math.abs(y - this._pinchBaselineY);

    // Determine dominant axis on first significant movement
    if (!this._pinchDominantAxis) {
      if (deltaX > this._pinchAxisThreshold || deltaY > this._pinchAxisThreshold) {
        // Lock to axis with greater movement
        this._pinchDominantAxis = deltaX > deltaY ? 'horizontal' : 'vertical';
      } else {
        // Still within deadzone, no control yet
        return;
      }
    }

    if (this._pinchDominantAxis === 'horizontal') {
      // Seek control (horizontal movement)
      if (!this._video.duration) return;

      const delta = x - this._pinchBaselineX;
      if (Math.abs(delta) < CONSTANTS.SEEK_DEADZONE) return;

      // Map X position to video time
      const targetTime = x * this._video.duration;
      this._video.currentTime = Math.max(0, Math.min(this._video.duration, targetTime));

    } else if (this._pinchDominantAxis === 'vertical') {
      // Volume control (vertical movement, already inverted)
      this._video.volume = Math.max(0, Math.min(1, y));
      this._video.muted = false;
    }
  }

  _detectFlick(landmarks, now) {
    // Track wrist X position for flick detection
    const wrist = landmarks[0];
    const currentX = wrist.x;

    if (this._flickStartX === null) {
      // Start tracking
      this._flickStartX = currentX;
      this._flickStartTime = now;
      return;
    }

    const deltaX = currentX - this._flickStartX;
    const deltaTime = now - this._flickStartTime;

    // Check if flick is fast enough
    if (deltaTime <= CONSTANTS.FLICK_TIME_WINDOW_MS) {
      // Still within time window, keep tracking
      if (Math.abs(deltaX) >= CONSTANTS.FLICK_VELOCITY_THRESHOLD) {
        // Fast horizontal movement detected
        const direction = deltaX > 0 ? 'right' : 'left';

        // Check cooldown (shared with discrete gestures)
        if ((now - this._lastDiscreteTime) >= CONSTANTS.DISCRETE_COOLDOWN_MS) {
          this._handleFlick(direction);
          this._lastDiscreteTime = now;
        }

        // Reset tracking after flick
        this._flickStartX = null;
        this._flickStartTime = null;
      }
    } else {
      // Time window expired, reset tracking
      this._flickStartX = currentX;
      this._flickStartTime = now;
    }
  }

  _handleFlick(direction) {
    if (!this._video) return;

    const skipAmount = direction === 'right' ? CONSTANTS.FLICK_SKIP_SEC : -CONSTANTS.FLICK_SKIP_SEC;
    this._video.currentTime = Math.max(
      0,
      Math.min(this._video.duration, this._video.currentTime + skipAmount)
    );

    this.dispatchEvent(new CustomEvent('gep-gesture', {
      composed: true,
      detail: {
        name: `Flick_${direction}`,
        confidence: 0.9,
        hands: 1
      }
    }));
  }

  _detectDiscreteGestures(landmarks, fingers, isFist) {
    const now = Date.now();

    // Closed fist = delimiter/reset only, no action
    if (isFist) {
      this._consecutiveGestureCount = 0;
      this._lastConsecutiveGesture = null;
      this._discreteHoldStart = null;
      this._discreteHoldGesture = null;
      return;
    }

    // Classify pose: only Open_Palm is mapped
    let gesture = null;

    // Open palm (all fingers extended) = play/pause toggle
    if (fingers.every(f => f)) {
      gesture = 'Open_Palm';
    }

    if (!gesture) {
      // No recognized gesture, reset
      this._consecutiveGestureCount = 0;
      this._lastConsecutiveGesture = null;
      this._discreteHoldStart = null;
      this._discreteHoldGesture = null;
      return;
    }

    // Consecutive-N: only count runs of same label
    if (gesture === this._lastConsecutiveGesture) {
      this._consecutiveGestureCount++;
    } else {
      this._consecutiveGestureCount = 1;
      this._lastConsecutiveGesture = gesture;
      this._discreteHoldStart = null;
      this._discreteHoldGesture = null;
    }

    // Need CONSECUTIVE_GESTURE_FRAMES in a row
    if (this._consecutiveGestureCount >= CONSTANTS.CONSECUTIVE_GESTURE_FRAMES) {
      // Start dwell timer if not already started
      if (!this._discreteHoldStart) {
        this._discreteHoldStart = now;
        this._discreteHoldGesture = gesture;
      }

      // Check if held long enough
      if (gesture === this._discreteHoldGesture &&
          (now - this._discreteHoldStart) >= CONSTANTS.DISCRETE_HOLD_MS) {

        // Check cooldown
        if ((now - this._lastDiscreteTime) >= CONSTANTS.DISCRETE_COOLDOWN_MS) {
          this._handleDiscreteGesture(gesture);
          this._lastDiscreteTime = now;

          // Reset state after firing
          this._consecutiveGestureCount = 0;
          this._lastConsecutiveGesture = null;
          this._discreteHoldStart = null;
          this._discreteHoldGesture = null;
        }
      }
    }
  }

  _getFingerStates(landmarks) {
    // Simple finger extension detection
    // Returns [thumb, index, middle, ring, pinky]

    const tips = [4, 8, 12, 16, 20];
    const pips = [3, 6, 10, 14, 18];

    return tips.map((tip, i) => {
      const tipY = landmarks[tip].y;
      const pipY = landmarks[pips[i]].y;

      // Thumb uses X instead of Y
      if (i === 0) {
        return Math.abs(landmarks[tip].x - landmarks[pips[i]].x) > 0.05;
      }

      return tipY < pipY - 0.02; // Extended if tip above PIP
    });
  }

  _handleDiscreteGesture(gesture) {
    if (!this._video) return;

    switch (gesture) {
      case 'Open_Palm':
        // Toggle play/pause
        if (this._video.paused) {
          this._video.play();
        } else {
          this._video.pause();
        }
        break;
    }

    this.dispatchEvent(new CustomEvent('gep-gesture', {
      composed: true,
      detail: {
        name: gesture,
        confidence: 0.9,
        hands: 1
      }
    }));
  }

  _renderHUD(results) {
    if (!this._hudCanvas || !this._hudCtx || !this._webcamVideo) return;

    const ctx = this._hudCtx;
    const canvas = this._hudCanvas;

    // Clear
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    // Draw webcam feed
    ctx.save();
    ctx.drawImage(this._webcamVideo, 0, 0, canvas.width, canvas.height);
    ctx.restore();

    // Draw landmarks
    if (results.landmarks && results.landmarks.length > 0) {
      for (let i = 0; i < results.landmarks.length; i++) {
        const landmarks = results.landmarks[i];
        const handedness = results.handednesses?.[i]?.[0];

        // Draw connections
        ctx.strokeStyle = '#22E06C';
        ctx.lineWidth = 2;

        const connections = [
          [0,1],[1,2],[2,3],[3,4],  // Thumb
          [0,5],[5,6],[6,7],[7,8],  // Index
          [0,9],[9,10],[10,11],[11,12],  // Middle
          [0,13],[13,14],[14,15],[15,16],  // Ring
          [0,17],[17,18],[18,19],[19,20],  // Pinky
          [5,9],[9,13],[13,17]  // Palm
        ];

        connections.forEach(([a, b]) => {
          const pointA = landmarks[a];
          const pointB = landmarks[b];
          ctx.beginPath();
          ctx.moveTo(pointA.x * canvas.width, pointA.y * canvas.height);
          ctx.lineTo(pointB.x * canvas.width, pointB.y * canvas.height);
          ctx.stroke();
        });

        // Draw points
        ctx.fillStyle = '#4AFF90';
        landmarks.forEach(point => {
          ctx.beginPath();
          ctx.arc(point.x * canvas.width, point.y * canvas.height, 3, 0, 2 * Math.PI);
          ctx.fill();
        });

        // Update label
        const label = this._shadow.querySelector('.hud-label');
        if (label) {
          const side = handedness?.categoryName || 'Unknown';
          let state = 'Detected';
          if (this._isPinching) {
            if (this._pinchDominantAxis === 'horizontal') {
              state = 'Seek';
            } else if (this._pinchDominantAxis === 'vertical') {
              state = 'Volume';
            } else {
              state = 'Pinching';
            }
          }
          label.textContent = `${side} hand ${state}`;
        }
      }
    } else {
      const label = this._shadow.querySelector('.hud-label');
      if (label) label.textContent = 'No hand';
    }
  }

  _showError(code, message) {
    const gate = this._shadow.querySelector('.enable-gate');
    if (!gate) return;

    gate.classList.remove('hidden');
    gate.innerHTML = `
      <div class="error-title">Error: ${code}</div>
      <div class="error-message">${message}</div>
    `;
  }

  disableCamera() {
    const wasActive = this._cameraActive;
    this._cameraActive = false;
    this._cameraRequest = null;
    this._pauseDetection();

    this._mediaStream?.getTracks().forEach(track => track.stop());
    this._mediaStream = null;
    if (this._webcamVideo) {
      this._webcamVideo.srcObject = null;
      this._webcamVideo = null;
    }
    this._handLandmarker?.close();
    this._handLandmarker = null;
    this._tutorialPose = null;
    this._discreteHoldGesture = null;
    this._isPinching = false;
    const hud = this._shadow.querySelector('.hud');
    hud?.classList.remove('active');
    this._hudCtx?.clearRect(0, 0, this._hudCanvas.width, this._hudCanvas.height);

    if (wasActive) this.dispatchEvent(new CustomEvent('gep-camera-off', {composed: true}));
  }

  destroy() {
    this.disableCamera();
    this._lifecycle?.abort();
    this._lifecycle = null;
    this._video = null;
    this._slottedVideo = null;
  }

  getVideoElement() {
    return this._video;
  }
}

// Register custom element
customElements.define('gesture-video-player', GestureVideoPlayer);

export default GestureVideoPlayer;
