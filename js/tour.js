/**
 * 初回アクセス向け スポットライト＋吹き出し形式の使い方ガイド
 */

const STORAGE_KEY = 'hospital_nav_guide_seen';

const TOUR_STEPS = [
  {
    selector: '#search-box',
    placement: 'bottom',
    radius: '999px',
    title: '行きたい場所をさがす',
    body: '検索バーに「トイレ」「会計」などを入力して、行きたい施設を探せます。',
  },
  {
    selector: '#quick-chips',
    placement: 'bottom',
    radius: '999px',
    title: 'ワンタップで検索する',
    body: 'よく使う施設はワンタップで探せます。右にスワイプすると他の施設も選べます。施設を選んで「ルート・案内」を押すと道順が表示されます。',
  },
  {
    selector: '#map-controls',
    placement: 'top',
    radius: '12px',
    title: 'マップの動かし方',
    body: '画面を1本指でなぞると移動（PCは左ドラッグ）、2本指（ホイール）で拡大縮小できます。右下のボタンで拡大・縮小・2D/3D切替・回転や視点リセットも簡単に操作できます。',
  },
  {
    selector: '#mode-eye-btn',
    placement: 'top',
    radius: '10px',
    title: '目線カメラで道順を確認',
    body: 'ルート表示後、ここを押すと実際に歩く目線で道順を確認できます。左の「全体マップ」でいつでも戻れます。',
  },
  {
    selector: '#about-btn',
    placement: 'bottom',
    radius: '50%',
    title: 'ガイドの見直しはこちら',
    body: '使い方がわからなくなったら、右上の「ⓘ」からいつでもこのガイドをもう一度見られます。',
  },
  {
    selector: null,
    placement: 'center',
    radius: '12px',
    title: '歩きスマホ禁止のお願い',
    emphasis: '歩きスマホはご遠慮ください',
    body: '院内での歩きスマホは周囲との接触や転倒につながり大変危険です。事前にルートを把握するか、必ず安全な場所で立ち止まって画面をご確認ください。',
  },
];

export function createGuideTour({ onBeforeStart } = {}) {
  const overlay = document.getElementById('tour-overlay');
  const backdrop = document.getElementById('tour-backdrop');
  const spotlight = document.getElementById('tour-spotlight');
  const popover = document.getElementById('tour-popover');
  const arrow = document.getElementById('tour-arrow');
  const stepCountEl = document.getElementById('tour-step-count');
  const titleEl = document.getElementById('tour-title');
  const emphasisEl = document.getElementById('tour-emphasis');
  const bodyEl = document.getElementById('tour-body');
  const closeBtn = document.getElementById('tour-close-btn');
  const skipBtn = document.getElementById('tour-skip-btn');
  const prevBtn = document.getElementById('tour-prev-btn');
  const nextBtn = document.getElementById('tour-next-btn');

  let active = false;
  let stepIndex = 0;

  function hasSeen() {
    try {
      if (localStorage.getItem(STORAGE_KEY) === '1') return true;
    } catch {
      // localStorage が使えない環境は sessionStorage を確認
    }
    try {
      if (sessionStorage.getItem(STORAGE_KEY) === '1') return true;
    } catch {
      // 無視
    }
    return false;
  }

  function markSeen() {
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // 無視
    }
    try {
      sessionStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // 無視
    }
  }

  function positionStep() {
    if (!active) return;
    const step = TOUR_STEPS[stepIndex];
    const targetEl = step.selector ? document.querySelector(step.selector) : null;

    if (!targetEl || targetEl.hidden) {
      // 対象なし（最終ステップ：歩きスマホ注意）は画面中央表示
      spotlight.hidden = true;
      backdrop.classList.add('is-dimmed');
      popover.classList.add('is-centered');
      arrow.hidden = true;
      popover.style.left = '50%';
      popover.style.top = '50%';
      popover.style.transform = 'translate(-50%, -50%)';
      return;
    }

    backdrop.classList.remove('is-dimmed');
    popover.classList.remove('is-centered');
    spotlight.hidden = false;

    const rect = targetEl.getBoundingClientRect();
    const pad = 6;
    const spotLeft = rect.left - pad;
    const spotTop = rect.top - pad;
    const spotWidth = rect.width + pad * 2;
    const spotHeight = rect.height + pad * 2;

    spotlight.style.left = `${spotLeft}px`;
    spotlight.style.top = `${spotTop}px`;
    spotlight.style.width = `${spotWidth}px`;
    spotlight.style.height = `${spotHeight}px`;
    spotlight.style.borderRadius = step.radius || '10px';

    // 吹き出しサイズ計測のため一度リセット
    popover.style.transform = 'none';
    popover.style.left = '0px';
    popover.style.top = '0px';
    const popRect = popover.getBoundingClientRect();
    const popW = popRect.width;
    const popH = popRect.height;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 12;
    const gap = 14;

    const targetCenterX = rect.left + rect.width / 2;
    const popLeft = Math.max(
      margin,
      Math.min(vw - popW - margin, targetCenterX - popW / 2)
    );

    let place = step.placement;
    if (place === 'bottom' && spotTop + spotHeight + gap + popH > vh - margin) {
      place = 'top';
    } else if (place === 'top' && spotTop - gap - popH < margin) {
      place = 'bottom';
    }

    const popTop =
      place === 'top'
        ? Math.max(margin, spotTop - gap - popH)
        : Math.min(vh - popH - margin, spotTop + spotHeight + gap);

    popover.style.left = `${popLeft}px`;
    popover.style.top = `${popTop}px`;

    // 吹き出しのしっぽ（三角）を対象ボタンの中心Xに合わせる
    arrow.hidden = false;
    arrow.classList.toggle('is-top', place === 'bottom');
    arrow.classList.toggle('is-bottom', place === 'top');
    const arrowLeft = Math.max(18, Math.min(popW - 18, targetCenterX - popLeft));
    arrow.style.left = `${arrowLeft}px`;
  }

  function renderStep() {
    const step = TOUR_STEPS[stepIndex];
    const total = TOUR_STEPS.length;
    const isFirst = stepIndex === 0;
    const isLast = stepIndex === total - 1;

    stepCountEl.textContent = `${stepIndex + 1} / ${total}`;
    titleEl.textContent = step.title;
    if (step.emphasis) {
      emphasisEl.innerHTML = `<svg class="tour-warn-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          <line x1="12" y1="9" x2="12" y2="13.5" />
          <circle cx="12" cy="17" r="0.9" fill="currentColor" stroke="none" />
        </svg>`;
      const textSpan = document.createElement('span');
      textSpan.textContent = step.emphasis;
      emphasisEl.appendChild(textSpan);
      emphasisEl.hidden = false;
    } else {
      emphasisEl.innerHTML = '';
      emphasisEl.hidden = true;
    }
    bodyEl.textContent = step.body;

    prevBtn.hidden = isFirst;
    skipBtn.hidden = isLast;
    nextBtn.textContent = isLast ? 'はじめる' : '次へ';

    // DOM更新直後に配置を計算
    requestAnimationFrame(positionStep);
  }

  function start() {
    if (typeof onBeforeStart === 'function') {
      onBeforeStart();
    }
    active = true;
    stepIndex = 0;
    overlay.hidden = false;
    renderStep();
  }

  function finish() {
    if (!active) return;
    active = false;
    overlay.hidden = true;
    markSeen();
  }

  function startIfFirstVisit() {
    if (hasSeen()) return;
    start();
  }

  nextBtn.addEventListener('click', () => {
    if (stepIndex < TOUR_STEPS.length - 1) {
      stepIndex += 1;
      renderStep();
    } else {
      finish();
    }
  });

  prevBtn.addEventListener('click', () => {
    if (stepIndex > 0) {
      stepIndex -= 1;
      renderStep();
    }
  });

  skipBtn.addEventListener('click', finish);
  closeBtn.addEventListener('click', finish);

  window.addEventListener('resize', () => {
    if (active) positionStep();
  });

  window.addEventListener('keydown', (e) => {
    if (!active) return;
    if (e.key === 'Escape') {
      finish();
    }
  });

  return {
    start,
    startIfFirstVisit,
    finish,
    isActive: () => active,
  };
}
