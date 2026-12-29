// Bộ quét mã vạch tối ưu cho iPhone Safari (zxing-wasm C++ WASM tự host tại /wasm/).
// Có: kiểm tra số kiểm tra GTIN + xác nhận 3 khung hình trùng, zoom 1×/1.5×/2×, đèn flash,
// đổi ống kính sau (macro), nút "Chụp ảnh đọc mã" dự phòng và "Nhập mã tay".

import {
  prepareZXingModule,
  readBarcodes,
  type ReadInputBarcodeFormat,
} from 'zxing-wasm/reader';

import { isPlausibleScan, ScanVoter } from './core/barcode_check.ts';
import { isValidGtin } from './core/barcode_check.ts';
import { el, showModal, showToast } from './ui/helpers.ts';

export type ScanMode = 'write' | 'read';

export interface ScanResult {
  code: string;
  mode: ScanMode;
}

const SCAN_FORMATS: ReadInputBarcodeFormat[] = ['EAN-13', 'EAN-8', 'UPC-A', 'UPC-E', 'Code128'];

let wasmReady = false;
function ensureWasmConfigured(): void {
  if (wasmReady) return;
  wasmReady = true;
  prepareZXingModule({
    overrides: {
      locateFile: (path: string, prefix: string) =>
        path.endsWith('.wasm') ? `/wasm/${path}` : prefix + path,
    },
  });
}

function playBeep(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = 1480;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.08);
    setTimeout(() => ctx.close().catch(() => {}), 200);
  } catch {
    // Safari có thể chặn âm thanh nếu chưa có tương tác — bỏ qua.
  }
}

interface ExtendedCapabilities extends MediaTrackCapabilities {
  zoom?: { min: number; max: number; step?: number };
  torch?: boolean;
}

export function openScanner(initialMode: ScanMode): Promise<ScanResult | null> {
  ensureWasmConfigured();

  return new Promise((resolve) => {
    let mode: ScanMode = initialMode;
    let done = false;
    let stream: MediaStream | null = null;
    let track: MediaStreamTrack | null = null;
    let torchOn = false;
    let currentZoom = 1;
    let rearDevices: MediaDeviceInfo[] = [];
    let activeDeviceIdx = 0;
    let scanTimer: ReturnType<typeof setTimeout> | null = null;
    let idleTimer: ReturnType<typeof setTimeout> | null = null;
    let scanningFrame = false;

    const voter = new ScanVoter(3);
    const cropCanvas = document.createElement('canvas');
    const cropCtx = cropCanvas.getContext('2d', { willReadFrequently: true });

    const root = el('div', { class: 'scanner-screen' });
    const titleEl = el('h1', { class: 'topbar-title', style: 'color: #fff;' }, mode === 'write' ? 'Quét để GHI' : 'Quét để ĐỌC');
    const closeBtn = el('button', { class: 'icon-btn', type: 'button', style: 'color: #fff;', 'aria-label': 'Đóng' }, '✕');
    const torchBtn = el('button', { class: 'icon-btn', type: 'button', style: 'color: #fff; display: none;', title: 'Đèn flash' }, '⚡');
    const lensBtn = el('button', { class: 'icon-btn', type: 'button', style: 'color: #fff; display: none;', title: 'Đổi ống kính' }, '🔄');

    const video = el('video', {
      class: 'scanner-video',
      playsinline: true,
      autoplay: true,
      muted: true,
    }) as HTMLVideoElement;

    const reticle = el('div', { class: mode === 'read' ? 'scanner-reticle read' : 'scanner-reticle' });
    const statusEl = el('div', { class: 'scanner-status' }, 'Đưa mã vạch vào giữa khung');
    const errorBox = el('div', { class: 'scanner-error', style: 'display: none;' });
    const zoomBar = el('div', { class: 'zoom-bar', style: 'display: none;' });

    const writeSeg = el('button', { type: 'button', class: mode === 'write' ? 'active' : '' }, '＋ Ghi');
    const readSeg = el('button', { type: 'button', class: mode === 'read' ? 'active' : '' }, '⌕ Đọc');

    const photoInput = el('input', {
      type: 'file',
      accept: 'image/*',
      capture: 'environment',
      style: 'display: none;',
    }) as HTMLInputElement;
    const photoBtn = el('button', { class: 'btn btn-tonal', type: 'button', style: 'flex: 1;' }, '📷 Chụp ảnh đọc mã');
    const manualBtn = el('button', { class: 'btn btn-outlined', type: 'button', style: 'flex: 1;' }, '⌨ Nhập mã tay');

    const updateModeUI = () => {
      titleEl.textContent = mode === 'write' ? 'Quét để GHI' : 'Quét để ĐỌC';
      writeSeg.className = mode === 'write' ? 'active' : '';
      readSeg.className = mode === 'read' ? 'active' : '';
      reticle.classList.toggle('read', mode === 'read');
    };

    writeSeg.addEventListener('click', () => {
      mode = 'write';
      updateModeUI();
    });
    readSeg.addEventListener('click', () => {
      mode = 'read';
      updateModeUI();
    });

    const stopStream = () => {
      if (scanTimer) {
        clearTimeout(scanTimer);
        scanTimer = null;
      }
      if (idleTimer) {
        clearTimeout(idleTimer);
        idleTimer = null;
      }
      if (stream) {
        for (const t of stream.getTracks()) t.stop();
        stream = null;
      }
      track = null;
      video.srcObject = null;
    };

    const cleanup = () => {
      stopStream();
      document.removeEventListener('visibilitychange', onVisibility);
      root.remove();
    };

    const finish = (result: ScanResult | null) => {
      if (done) return;
      done = true;
      if (result) {
        try {
          navigator.vibrate?.(40);
        } catch {
          // Bỏ qua.
        }
        playBeep();
      }
      cleanup();
      resolve(result);
    };

    const onVisibility = () => {
      if (document.hidden && !done) {
        stopStream();
      } else if (!document.hidden && !done && !stream) {
        void startCamera(rearDevices[activeDeviceIdx]?.deviceId);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    closeBtn.addEventListener('click', () => finish(null));

    torchBtn.addEventListener('click', async () => {
      if (!track) return;
      torchOn = !torchOn;
      try {
        await track.applyConstraints({
          advanced: [{ torch: torchOn } as MediaTrackConstraintSet],
        });
        torchBtn.style.opacity = torchOn ? '1' : '0.65';
      } catch {
        torchOn = !torchOn;
        showToast('Thiết bị không bật được đèn flash', { error: true });
      }
    });

    lensBtn.addEventListener('click', async () => {
      if (rearDevices.length < 2) return;
      activeDeviceIdx = (activeDeviceIdx + 1) % rearDevices.length;
      await startCamera(rearDevices[activeDeviceIdx].deviceId);
    });

    const renderZoomControls = (cap: ExtendedCapabilities) => {
      zoomBar.innerHTML = '';
      if (!cap.zoom || cap.zoom.max <= cap.zoom.min) {
        zoomBar.style.display = 'none';
        return;
      }
      const { min, max } = cap.zoom;
      const presets = [1, 1.5, 2].filter((z) => z >= min - 0.05 && z <= max + 0.05);
      if (presets.length < 2) {
        zoomBar.style.display = 'none';
        return;
      }
      zoomBar.style.display = 'flex';
      for (const preset of presets) {
        const clamped = Math.min(max, Math.max(min, preset));
        const pill = el(
          'button',
          {
            type: 'button',
            class: Math.abs(currentZoom - clamped) < 0.15 ? 'zoom-pill active' : 'zoom-pill',
          },
          `${preset}×`,
        );
        pill.addEventListener('click', async () => {
          if (!track) return;
          try {
            await track.applyConstraints({
              advanced: [{ zoom: clamped } as MediaTrackConstraintSet],
            });
            currentZoom = clamped;
            renderZoomControls(cap);
          } catch {
            showToast('Không đổi được mức zoom');
          }
        });
        zoomBar.appendChild(pill);
      }
    };

    const scheduleScan = (delay = 100) => {
      if (done || !stream) return;
      scanTimer = setTimeout(() => void scanTick(), delay);
    };

    const scanTick = async () => {
      if (done || !stream || scanningFrame) return;
      if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0 || !cropCtx) {
        return scheduleScan(120);
      }
      scanningFrame = true;
      try {
        const vw = video.videoWidth;
        const vh = video.videoHeight;
        // Cắt vùng giữa khung ngắm để giảm tải CPU và tránh bắt nhầm mã bên cạnh.
        const cropW = Math.round(vw * 0.88);
        const cropH = Math.round(vh * 0.42);
        const sx = Math.round((vw - cropW) / 2);
        const sy = Math.round((vh - cropH) / 2);
        const scale = cropW > 720 ? 720 / cropW : 1;
        const dw = Math.max(1, Math.round(cropW * scale));
        const dh = Math.max(1, Math.round(cropH * scale));
        if (cropCanvas.width !== dw || cropCanvas.height !== dh) {
          cropCanvas.width = dw;
          cropCanvas.height = dh;
        }
        cropCtx.drawImage(video, sx, sy, cropW, cropH, 0, 0, dw, dh);
        const imageData = cropCtx.getImageData(0, 0, dw, dh);
        const results = await readBarcodes(imageData, {
          formats: SCAN_FORMATS,
          tryHarder: true,
          tryRotate: false,
          tryInvert: false,
          maxNumberOfSymbols: 3,
        });
        if (done) return;
        const valid = results
          .map((r) => ({ text: r.text.trim(), format: r.format }))
          .filter((r) => isPlausibleScan(r.text, r.format))
          .map((r) => r.text);
        if (valid.length > 0) {
          const hit = voter.add(valid);
          if (hit) {
            return finish({ code: hit, mode });
          }
          reticle.classList.add('voting');
          statusEl.textContent = `Đang xác nhận (${voter.progress}/${voter.needed})…`;
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            voter.reset();
            reticle.classList.remove('voting');
            statusEl.textContent = 'Đưa mã vạch vào giữa khung';
          }, 800);
        }
      } catch {
        // Bỏ qua lỗi khung hình đơn lẻ.
      } finally {
        scanningFrame = false;
      }
      scheduleScan(95);
    };

    const startCamera = async (deviceId?: string) => {
      stopStream();
      errorBox.style.display = 'none';
      video.style.display = 'block';
      reticle.style.display = 'block';
      statusEl.style.display = 'block';
      torchOn = false;
      torchBtn.style.opacity = '0.65';

      try {
        const videoConstraint: MediaTrackConstraints = deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 1920 }, height: { ideal: 1080 } }
          : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } };
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraint, audio: false });
        } catch {
          // Fallback nhẹ hơn cho máy đời cũ hoặc trình duyệt từ chối Full HD.
          stream = await navigator.mediaDevices.getUserMedia({
            video: deviceId ? { deviceId: { exact: deviceId } } : { facingMode: 'environment' },
            audio: false,
          });
        }
        if (done) {
          stopStream();
          return;
        }
        video.srcObject = stream;
        await video.play().catch(() => {});
        track = stream.getVideoTracks()[0] ?? null;

        if (track && typeof track.getCapabilities === 'function') {
          const cap = track.getCapabilities() as ExtendedCapabilities;
          torchBtn.style.display = cap.torch ? 'inline-flex' : 'none';
          if (cap.zoom) {
            const settings = track.getSettings() as MediaTrackSettings & { zoom?: number };
            currentZoom = settings.zoom ?? cap.zoom.min;
          }
          renderZoomControls(cap);
        } else {
          torchBtn.style.display = 'none';
          zoomBar.style.display = 'none';
        }

        // Tìm danh sách camera sau (iPhone Pro có nhiều ống kính, hữu ích khi quét mã nhỏ/gần).
        if (rearDevices.length === 0 && navigator.mediaDevices.enumerateDevices) {
          const all = await navigator.mediaDevices.enumerateDevices();
          rearDevices = all.filter(
            (d) => d.kind === 'videoinput' && !/front|trước|facetime/i.test(d.label),
          );
          if (rearDevices.length > 1) {
            lensBtn.style.display = 'inline-flex';
          }
        }

        scheduleScan(250);
      } catch (e) {
        video.style.display = 'none';
        reticle.style.display = 'none';
        statusEl.style.display = 'none';
        zoomBar.style.display = 'none';
        torchBtn.style.display = 'none';
        const isDenied = e instanceof Error && (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError');
        errorBox.textContent = isDenied
          ? 'Chưa có quyền dùng camera. Vào Cài đặt → Safari → Camera → Cho phép, hoặc dùng nút "Chụp ảnh đọc mã" bên dưới.'
          : 'Không mở được camera trực tiếp. Bạn có thể bấm "Chụp ảnh đọc mã" hoặc "Nhập mã tay" bên dưới.';
        errorBox.style.display = 'block';
      }
    };

    photoBtn.addEventListener('click', () => photoInput.click());
    photoInput.addEventListener('change', async () => {
      const file = photoInput.files?.[0];
      photoInput.value = '';
      if (!file) return;
      statusEl.textContent = 'Đang đọc mã từ ảnh…';
      statusEl.style.display = 'block';
      try {
        const results = await readBarcodes(file, {
          formats: SCAN_FORMATS,
          tryHarder: true,
          tryRotate: true,
          tryInvert: true,
        });
        const hit = results
          .map((r) => ({ text: r.text.trim(), format: r.format }))
          .find((r) => isPlausibleScan(r.text, r.format));
        if (hit) {
          finish({ code: hit.text, mode });
        } else {
          showToast('Chưa đọc được mã vạch trong ảnh — thử chụp rõ hơn hoặc đủ sáng', { error: true });
          statusEl.textContent = 'Đưa mã vạch vào giữa khung';
        }
      } catch {
        showToast('Không xử lý được ảnh chụp', { error: true });
      }
    });

    manualBtn.addEventListener('click', () => {
      showModal((close) => {
        const input = el('input', {
          class: 'input',
          type: 'text',
          inputmode: 'numeric',
          placeholder: 'Dãy số dưới mã vạch',
        }) as HTMLInputElement;
        const err = el('div', { class: 'helper error', style: 'min-height: 18px; margin-top: 4px;' });
        const submit = () => {
          const v = input.value.replace(/\s+/g, '');
          if (!v) return close();
          if (/^(\d{8}|\d{12}|\d{13})$/.test(v) && !isValidGtin(v)) {
            err.textContent = 'Sai số kiểm tra — xem lại từng số';
            input.classList.add('error');
            return;
          }
          close();
          finish({ code: v, mode });
        };
        input.addEventListener('input', () => {
          err.textContent = '';
          input.classList.remove('error');
        });
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            submit();
          }
        });
        const cancelBtn = el('button', { class: 'btn btn-text', type: 'button' }, 'Huỷ');
        const okBtn = el('button', { class: 'btn btn-primary', type: 'button' }, 'OK');
        cancelBtn.addEventListener('click', close);
        okBtn.addEventListener('click', submit);
        setTimeout(() => input.focus(), 40);
        return el(
          'div',
          { class: 'modal-box', role: 'dialog', 'aria-modal': 'true' },
          el('h2', { class: 'modal-title' }, 'Nhập mã vạch'),
          input,
          err,
          el('div', { class: 'modal-actions' }, cancelBtn, okBtn),
        );
      });
    });

    root.appendChild(el('div', { class: 'scanner-topbar' }, closeBtn, titleEl, lensBtn, torchBtn));
    root.appendChild(
      el(
        'div',
        { class: 'scanner-body' },
        video,
        reticle,
        statusEl,
        errorBox,
        el('div', { class: 'scanner-mode-wrap' }, el('div', { class: 'segmented' }, writeSeg, readSeg)),
        el(
          'div',
          { class: 'scanner-controls' },
          zoomBar,
          el('div', { class: 'row-tight' }, photoBtn, manualBtn),
          photoInput,
        ),
      ),
    );
    document.body.appendChild(root);

    if (!navigator.mediaDevices?.getUserMedia) {
      video.style.display = 'none';
      reticle.style.display = 'none';
      statusEl.style.display = 'none';
      errorBox.textContent =
        'Trình duyệt này chưa hỗ trợ camera trực tiếp (cần chạy trên HTTPS). Bạn vẫn có thể dùng "Chụp ảnh đọc mã" hoặc "Nhập mã tay".';
      errorBox.style.display = 'block';
    } else {
      void startCamera();
    }
  });
}
