import * as THREE from 'three';
import { MapControls } from 'three/addons/controls/MapControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  CSS2DRenderer,
  CSS2DObject,
} from 'three/addons/renderers/CSS2DRenderer.js';
import {
  buildGraph,
  findShortestPath,
  resolveDestinationId,
} from './router.js';
import { RailCameraController } from './railCamera.js';
import { RouteEditor } from './editor.js';
import { THEMES, DEFAULT_THEME_ID } from './themes.js';
import { createDestinationSearcher } from './search.js';
import { getDestinationIconSpec } from './icons.js';
import { createGuideTour } from './tour.js';

// DOM要素（ナビ・検索・施設詳細・ルート検索）
const container = document.getElementById('canvas-container');
const navColumn = document.getElementById('nav-column');
const navCollapseBtn = document.getElementById('nav-collapse-btn');
const navReopenBtn = document.getElementById('nav-reopen-btn');

const searchBox = document.getElementById('search-box');
const searchInput = document.getElementById('search-input');
const searchClearBtn = document.getElementById('search-clear-btn');
const searchResultsEl = document.getElementById('search-results');
const quickChipsEl = document.getElementById('quick-chips');
const quickChipBtns = Array.from(document.querySelectorAll('[data-chip-query]'));

const placeDetailEl = document.getElementById('place-detail');
const placeDetailNameEl = document.getElementById('place-detail-name');
const placeDetailFloorEl = document.getElementById('place-detail-floor');
const placeDetailAreaEl = document.getElementById('place-detail-area');
const startRouteBtn = document.getElementById('start-route-btn');

const routePanel = document.getElementById('route-panel');
const routeBackBtn = document.getElementById('route-back-btn');
const fromBox = document.getElementById('from-box');
const fromInput = document.getElementById('from-input');
const fromClearBtn = document.getElementById('from-clear-btn');
const fromResultsEl = document.getElementById('from-results');
const toBox = document.getElementById('to-box');
const toInput = document.getElementById('to-input');
const toClearBtn = document.getElementById('to-clear-btn');
const toResultsEl = document.getElementById('to-results');
const swapBtn = document.getElementById('swap-btn');
const routeSummary = document.getElementById('route-summary');
const routeDistanceEl = document.getElementById('route-distance');
const pinConfirmBar = document.getElementById('pin-confirm-bar');
const pinConfirmNameEl = document.getElementById('pin-confirm-name');
const pinConfirmFromBtn = document.getElementById('pin-confirm-from-btn');
const pinConfirmToBtn = document.getElementById('pin-confirm-to-btn');
const pinConfirmCancelBtn = document.getElementById('pin-confirm-cancel-btn');

// DOM要素（ユーティリティ・マップ操作ボタン・About・開発パネル）
const resetViewBtn = document.getElementById('reset-view-btn');
const mapControlsEl = document.getElementById('map-controls');
const mapZoomInBtn = document.getElementById('map-zoom-in-btn');
const mapZoomOutBtn = document.getElementById('map-zoom-out-btn');
const mapTiltBtn = document.getElementById('map-tilt-btn');
const mapRotateBtn = document.getElementById('map-rotate-btn');
const aboutBtn = document.getElementById('about-btn');
const aboutModal = document.getElementById('about-modal');
const aboutCloseBtn = document.getElementById('about-close-btn');
const aboutOpenGuideBtn = document.getElementById('about-open-guide-btn');
const creditOrganizationEl = document.getElementById('credit-organization');
const creditLeaderEl = document.getElementById('credit-leader');
const creditModelersEl = document.getElementById('credit-modelers');
const devPanel = document.getElementById('dev-panel');
const clipToggle = document.getElementById('clip-toggle');
const clipSlider = document.getElementById('clip-slider');
const clipValueLabel = document.getElementById('clip-value');
const clipResetBtn = document.getElementById('clip-reset-btn');
const debugToggle = document.getElementById('debug-toggle');
const labelToggle = document.getElementById('label-toggle');
const statusLabel = document.getElementById('status');
const toastEl = document.getElementById('toast');

// DOM要素（視点モード切替 & 目線カメラ操作）
const modeOverviewBtn = document.getElementById('mode-overview-btn');
const modeEyeBtn = document.getElementById('mode-eye-btn');
const railControlsEl = document.getElementById('rail-controls');
const railRouteTitleEl = document.getElementById('rail-route-title');
const railRemainingEl = document.getElementById('rail-remaining');
const railProgressEl = document.getElementById('rail-progress');
const railPrevBtn = document.getElementById('rail-prev-btn');
const railPlayBtn = document.getElementById('rail-play-btn');
const railNextBtn = document.getElementById('rail-next-btn');
const railCenterLookBtn = document.getElementById('rail-center-look-btn');

// DOM要素（経路接続エディタ）
const editorToggle = document.getElementById('editor-toggle');
const editorControlsEl = document.getElementById('editor-controls');
const editorInfoEl = document.getElementById('editor-info');
const editorHintEl = document.getElementById('editor-hint');
const editorUndoBtn = document.getElementById('editor-undo-btn');
const editorClearSelBtn = document.getElementById('editor-clear-sel-btn');
const editorCopyJsonBtn = document.getElementById('editor-copy-json-btn');
const editorDownloadJsonBtn = document.getElementById('editor-download-json-btn');

// アプリ状態
const state = {
  mapData: null,
  destinationsById: new Map(),
  nodePositions: new Map(),
  roomCenters: new Map(),
  roomMeshesById: new Map(),
  occluderMeshes: [],
  graph: null,
  modelMaterials: [],
  labelObjects: new Map(),
  labelMeta: new Map(),
  buildingCenter: new THREE.Vector3(),
  buildingMin: new THREE.Vector3(),
  buildingSize: new THREE.Vector3(),
  buildingMaxDim: 40,
  estimatedFloorY: 3.1,
  avgWaypointY: 3.2,
  defaultClipHeight: 6.0,
  arrowTexture: null,
  startBeacon: null,
  goalBeacon: null,
  currentPathIds: [],
  viewMode: 'overview', // 'overview' | 'eye'
  cardMode: 'search',   // 'search' | 'detail' | 'route'
  inspectedDestId: '',
  pendingPinDestId: '',
  fromId: '',
  toId: '',
  savedOverview: null,
  savedPreEditorCamera: null,
  themeId: DEFAULT_THEME_ID,
  searcher: null,
  pinnedSearchIds: new Set(),
  cameraTransition: null,
  panBounds: null,
};

let toastTimer = null;
function showToast(message, durationMs = 2400) {
  if (!toastEl) return;
  toastEl.textContent = message;
  toastEl.hidden = false;
  toastEl.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.classList.remove('is-visible');
    setTimeout(() => {
      if (!toastEl.classList.contains('is-visible')) {
        toastEl.hidden = true;
      }
    }, 220);
  }, durationMs);
}

// 1. シーン・カメラ・レンダラー初期化
const scene = new THREE.Scene();
scene.background = new THREE.Color(THEMES[DEFAULT_THEME_ID].sceneBg);

const camera = new THREE.PerspectiveCamera(
  45,
  window.innerWidth / window.innerHeight,
  0.1,
  2000
);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.localClippingEnabled = true;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
container.appendChild(renderer.domElement);

// 3D空間上の丸アイコン用 CSS2DRenderer
const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(window.innerWidth, window.innerHeight);
labelRenderer.domElement.id = 'label-layer';
container.appendChild(labelRenderer.domElement);

// 2. MapControls（Googleマップ風：左ドラッグ/1本指で地図移動、右ドラッグ/2本指で回転・拡大縮小）
const controls = new MapControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;
controls.screenSpacePanning = false;
controls.minPolarAngle = 0.02;
controls.maxPolarAngle = THREE.MathUtils.degToRad(62);
controls.minDistance = 12;
controls.maxDistance = 180;

function applyOverviewControlsMapping() {
  controls.enableRotate = true;
  controls.screenSpacePanning = false;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.PAN,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.ROTATE,
  };
  controls.touches = {
    ONE: THREE.TOUCH.PAN,
    TWO: THREE.TOUCH.DOLLY_ROTATE,
  };
}

applyOverviewControlsMapping();

function isTouchOrMobile() {
  return (
    window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 768
  );
}

/**
 * スマホ（タッチ操作）ではモデルの回転・パン・ズーム感度を下げて扱いやすくする
 */
function applyResponsiveControlsSensitivity() {
  if (isTouchOrMobile()) {
    controls.rotateSpeed = 0.52;
    controls.panSpeed = 0.85;
    controls.zoomSpeed = 0.72;
  } else {
    controls.rotateSpeed = 0.75;
    controls.panSpeed = 1.0;
    controls.zoomSpeed = 0.95;
  }
}

/**
 * 画面縦横比に応じた目線カメラの視野角（FOV）を算出する
 * 縦長スマホでは垂直FOVを広げて引きの広角画角にし、左右の壁・看板・曲がり角を広く映す
 */
function computeEyeModeFov() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  if (aspect >= 1.0) return 60;
  // 水平FOV 約58° を目標にしつつ、歪みが出すぎない 92° を上限にする
  const targetHorizRad = THREE.MathUtils.degToRad(58);
  const vertRad = 2 * Math.atan(Math.tan(targetHorizRad / 2) / aspect);
  return THREE.MathUtils.clamp(THREE.MathUtils.radToDeg(vertRad), 64, 92);
}

function computeOverviewFov() {
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  return aspect < 0.75 ? 52 : 45;
}

applyResponsiveControlsSensitivity();
camera.fov = computeOverviewFov();
camera.updateProjectionMatrix();

controls.addEventListener('start', () => {
  state.cameraTransition = null;
});

// 3. ライティング
const ambientLight = new THREE.AmbientLight(0xffffff, 0.9);
scene.add(ambientLight);

const hemiLight = new THREE.HemisphereLight(0xf8fafc, 0x334155, 0.85);
hemiLight.position.set(0, 50, 0);
scene.add(hemiLight);

const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.15);
dirLight1.position.set(40, 80, 50);
scene.add(dirLight1);

const dirLight2 = new THREE.DirectionalLight(0xdbeafe, 0.45);
dirLight2.position.set(-40, 50, -50);
scene.add(dirLight2);

// 4. シーングループ
const routeGroup = new THREE.Group();
routeGroup.name = 'RouteVisuals';
scene.add(routeGroup);

const labelGroup = new THREE.Group();
labelGroup.name = 'DestinationLabels';
scene.add(labelGroup);

const debugGroup = new THREE.Group();
debugGroup.name = 'DebugMarkers';
debugGroup.visible = false;
scene.add(debugGroup);

// 5. クリッピング平面
const clipPlane = new THREE.Plane(new THREE.Vector3(0, -1, 0), 100);

function applyClippingEnabled(enabled) {
  const planes = enabled ? [clipPlane] : [];
  for (const mat of state.modelMaterials) {
    mat.clippingPlanes = planes;
    mat.needsUpdate = true;
  }
  clipToggle.checked = enabled;
  clipSlider.disabled = !enabled || state.viewMode === 'eye';
}

function setClipHeight(height) {
  clipPlane.constant = height;
  clipSlider.value = height.toFixed(2);
  clipValueLabel.textContent = `${height.toFixed(2)} m`;
}

// 6. 目線カメラコントローラー初期化
const railCamera = new RailCameraController(camera, {
  onStateChange: (info) => {
    railRouteTitleEl.textContent = info.routeTitle || '';
    railRemainingEl.textContent =
      info.u >= 0.995 ? '到着' : `残り 約 ${Math.ceil(info.remainingMeters)} m`;
    railProgressEl.value = String(Math.round(info.u * 1000));
    railPrevBtn.disabled = !info.canPrev;
    railNextBtn.disabled = !info.canNext;
    if (railCenterLookBtn) {
      railCenterLookBtn.hidden = !info.isLookingAway;
    }

    if (info.isPlaying) {
      railPlayBtn.textContent = '⏸ 一時停止';
      railPlayBtn.classList.add('is-playing');
    } else if (info.u >= 0.995) {
      railPlayBtn.textContent = '↻ もう一度再生';
      railPlayBtn.classList.remove('is-playing');
    } else {
      railPlayBtn.textContent = '▶ 自動で進む';
      railPlayBtn.classList.remove('is-playing');
    }
  },
});

// 7. 開発用経路接続エディタ初期化
const routeEditor = new RouteEditor({
  scene,
  camera,
  domElement: renderer.domElement,
  getMapData: () => state.mapData,
  getNodePositions: () => state.nodePositions,
  onGraphChanged: () => {
    if (!state.mapData) return;
    state.graph = buildGraph(state.mapData.edges, state.nodePositions);
    rebuildDebugVisuals();
    updateRoute();
  },
  onEditorStateChange: (info) => {
    editorUndoBtn.disabled = !info.canUndo;
    editorClearSelBtn.disabled = !info.selectedNodeId;
    const selText = info.selectedNodeId ? `選択中: ${info.selectedNodeId}` : '選択なし';
    const hovText = info.hoveredNodeId ? ` ｜ 指し先: ${info.hoveredNodeId}` : '';
    editorInfoEl.textContent = `${selText}${hovText} ｜ 接続数: ${info.edgeCount}`;
    if (info.message) {
      editorHintEl.textContent = info.message;
    }
  },
});

/**
 * 正面玄関の少し上から1Fロビー全体を見下ろす基準ターゲットとカメラ位置を Box3 から算出
 */
function getOverviewFraming() {
  const {
    buildingMin: min,
    buildingCenter: center,
    buildingSize: size,
    estimatedFloorY,
  } = state;

  const focusZ = center.z + size.z * 0.045;

  const target = new THREE.Vector3(
    min.x + size.x * 0.135,
    estimatedFloorY,
    focusZ
  );

  const position = new THREE.Vector3(
    min.x - size.x * 0.05,
    estimatedFloorY + size.x * 0.155,
    focusZ
  );

  // 画面比率に合わせて初期カメラ距離を引く（PCは少し広めに、縦長スマホはさらに引いて全体を見渡せる画角にする）
  const offset = position.clone().sub(target);
  const aspect = window.innerWidth / Math.max(1, window.innerHeight);
  if (aspect < 0.85) {
    const pullback = THREE.MathUtils.clamp(1.15 / aspect, 1.55, 2.1);
    target.x += size.x * 0.016;
    position.copy(target).addScaledVector(offset, pullback);
  } else {
    const desktopPullback = 1.28;
    position.copy(target).addScaledVector(offset, desktopPullback);
  }

  return { position, target };
}

function enterTopDownCamera() {
  const { buildingMin: min, buildingCenter: center, buildingSize: size, estimatedFloorY } = state;
  state.cameraTransition = null;
  state.savedPreEditorCamera = {
    position: camera.position.clone(),
    target: controls.target.clone(),
    clipEnabled: clipToggle.checked,
    debugVisible: debugGroup.visible,
  };

  const focusX = min.x + size.x * 0.28;
  controls.target.set(focusX, estimatedFloorY, center.z);
  camera.position.set(focusX - 0.05, estimatedFloorY + Math.max(size.x * 0.65, size.z * 1.15), center.z);
  camera.updateProjectionMatrix();

  controls.enableRotate = false;
  controls.screenSpacePanning = true;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.PAN,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN,
  };
  controls.touches = {
    ONE: THREE.TOUCH.PAN,
    TWO: THREE.TOUCH.DOLLY_PAN,
  };
  controls.update();
}

function exitTopDownCamera() {
  applyOverviewControlsMapping();

  if (state.savedPreEditorCamera) {
    camera.position.copy(state.savedPreEditorCamera.position);
    controls.target.copy(state.savedPreEditorCamera.target);
    applyClippingEnabled(state.savedPreEditorCamera.clipEnabled);
    debugToggle.checked = state.savedPreEditorCamera.debugVisible;
    debugGroup.visible = state.savedPreEditorCamera.debugVisible;
    state.savedPreEditorCamera = null;
  } else {
    resetCameraView();
  }
  controls.update();
}

// 8. 全体マップモード ⇔ 目線カメラモード 切り替え
function setViewMode(mode) {
  if (mode === state.viewMode) return;
  state.cameraTransition = null;

  if (mode === 'eye') {
    if (!railCamera.hasRoute()) {
      showToast('出発地と目的地を設定すると、目線カメラでルート案内できます');
      return;
    }

    if (routeEditor.enabled) {
      editorToggle.checked = false;
      setEditorEnabled(false);
    }

    state.savedOverview = {
      position: camera.position.clone(),
      target: controls.target.clone(),
      clipEnabled: clipToggle.checked,
      navWasVisible: !navColumn.hidden,
    };

    state.viewMode = 'eye';
    controls.enabled = false;

    applyClippingEnabled(false);
    clipToggle.disabled = true;
    clipResetBtn.disabled = true;

    // 縦長スマホでは広角FOVにして視界を広げ、上カードも自動で畳んで画面を広く確保する
    camera.fov = computeEyeModeFov();
    camera.near = 0.1;
    camera.updateProjectionMatrix();

    if (window.innerWidth < 768 && !navColumn.hidden) {
      navColumn.hidden = true;
      navReopenBtn.hidden = false;
      hideAllDropdowns();
    }

    railCamera.enter();

    modeOverviewBtn.classList.remove('is-active');
    modeOverviewBtn.setAttribute('aria-pressed', 'false');
    modeEyeBtn.classList.add('is-active');
    modeEyeBtn.setAttribute('aria-pressed', 'true');
    railControlsEl.hidden = false;
    resetViewBtn.hidden = true;
    if (mapControlsEl) mapControlsEl.hidden = true;
    renderer.domElement.style.cursor = 'grab';
    updateLabelOcclusion(true);
    return;
  }

  railCamera.exit();
  state.viewMode = 'overview';
  renderer.domElement.style.cursor = '';

  camera.fov = computeOverviewFov();
  camera.updateProjectionMatrix();

  controls.enabled = true;
  clipToggle.disabled = false;
  clipResetBtn.disabled = false;

  const restoreClip = state.savedOverview ? state.savedOverview.clipEnabled : true;
  applyClippingEnabled(restoreClip);

  if (state.savedOverview?.navWasVisible && navColumn.hidden) {
    navColumn.hidden = false;
    navReopenBtn.hidden = true;
  }

  if (state.savedOverview) {
    camera.position.copy(state.savedOverview.position);
    controls.target.copy(state.savedOverview.target);
    controls.update();
  } else {
    resetCameraView();
  }

  modeEyeBtn.classList.remove('is-active');
  modeEyeBtn.setAttribute('aria-pressed', 'false');
  modeOverviewBtn.classList.add('is-active');
  modeOverviewBtn.setAttribute('aria-pressed', 'true');
  railControlsEl.hidden = true;
  resetViewBtn.hidden = false;
  if (mapControlsEl) mapControlsEl.hidden = false;
  updateLabelOcclusion(true);
}

function setEditorEnabled(enabled) {
  if (enabled && state.viewMode === 'eye') {
    setViewMode('overview');
  }

  editorControlsEl.hidden = !enabled;
  document.body.classList.toggle('is-editor-mode', enabled);

  if (enabled) {
    enterTopDownCamera();
    applyClippingEnabled(true);
    debugToggle.checked = true;
    debugGroup.visible = true;
    rebuildDebugVisuals();
  } else {
    exitTopDownCamera();
  }

  if (mapTiltBtn) mapTiltBtn.disabled = enabled;
  if (mapRotateBtn) mapRotateBtn.disabled = enabled;

  routeEditor.setEnabled(enabled);
}

// 9. テーマ管理（案C ライト／ダーク）
function getActiveTheme() {
  return THEMES[state.themeId] || THEMES[DEFAULT_THEME_ID];
}

function applyTheme(themeId) {
  const theme = THEMES[themeId] || THEMES[DEFAULT_THEME_ID];
  state.themeId = theme.id;

  document.documentElement.dataset.theme = theme.id;
  scene.background = new THREE.Color(theme.sceneBg);

  if (state.graph && state.fromId && state.toId) {
    renderRouteVisualsOnly(state.fromId, state.toId);
  }
}

// 10. 床面ルート線描画（単色の太い一本線）
function buildRouteCurvePath(points, filletRadius = 0.45) {
  const curvePath = new THREE.CurvePath();
  if (points.length < 2) return curvePath;

  if (points.length === 2) {
    curvePath.add(new THREE.LineCurve3(points[0], points[1]));
    return curvePath;
  }

  let currentStart = points[0].clone();

  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const corner = points[i];
    const next = points[i + 1];

    const vIn = new THREE.Vector3().subVectors(corner, prev);
    const vOut = new THREE.Vector3().subVectors(next, corner);
    const lenIn = vIn.length();
    const lenOut = vOut.length();

    if (lenIn < 0.01 || lenOut < 0.01) continue;

    const r = Math.min(filletRadius, lenIn * 0.35, lenOut * 0.35);
    const entryPt = corner.clone().addScaledVector(vIn.normalize(), -r);
    const exitPt = corner.clone().addScaledVector(vOut.normalize(), r);

    if (currentStart.distanceTo(entryPt) > 0.005) {
      curvePath.add(new THREE.LineCurve3(currentStart, entryPt));
    }
    curvePath.add(new THREE.QuadraticBezierCurve3(entryPt, corner, exitPt));
    currentStart = exitPt;
  }

  const lastPt = points[points.length - 1];
  if (currentStart.distanceTo(lastPt) > 0.005) {
    curvePath.add(new THREE.LineCurve3(currentStart, lastPt));
  }

  return curvePath;
}

/**
 * 曲線に沿って床面に単色の太い一本線（両端丸キャップ付き）を描画する
 */
function addFloorRouteLine(curvePath, yOffset) {
  const totalLen = curvePath.getLength();
  if (totalLen < 0.05) return;

  const theme = getActiveTheme();
  const width = theme.routeLineWidth ?? 0.42;
  const divisions = Math.max(32, Math.ceil(totalLen * 6));
  const pts = curvePath.getSpacedPoints(divisions);

  const positions = [];
  const indices = [];
  const halfW = width * 0.5;
  const up = new THREE.Vector3(0, 1, 0);

  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    const prev = pts[Math.max(0, i - 1)];
    const next = pts[Math.min(pts.length - 1, i + 1)];
    const tangent = new THREE.Vector3().subVectors(next, prev);
    tangent.y = 0;
    if (tangent.lengthSq() < 1e-6) {
      tangent.set(0, 0, -1);
    } else {
      tangent.normalize();
    }
    const right = new THREE.Vector3().crossVectors(tangent, up).normalize();

    const leftPt = curr.clone().addScaledVector(right, -halfW);
    const rightPt = curr.clone().addScaledVector(right, halfW);
    positions.push(leftPt.x, yOffset, leftPt.z);
    positions.push(rightPt.x, yOffset, rightPt.z);

    if (i < pts.length - 1) {
      const base = i * 2;
      indices.push(base, base + 1, base + 2);
      indices.push(base + 1, base + 3, base + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mat = new THREE.MeshBasicMaterial({
    color: theme.routeLineColor ?? 0x00e2c2,
    side: THREE.DoubleSide,
    toneMapped: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  routeGroup.add(new THREE.Mesh(geo, mat));

  // 始点・終点の端を丸く仕上げる
  const capGeo = new THREE.CircleGeometry(halfW, 20);
  capGeo.rotateX(-Math.PI / 2);

  const startCap = new THREE.Mesh(capGeo, mat);
  startCap.position.set(pts[0].x, yOffset, pts[0].z);
  routeGroup.add(startCap);

  const lastPt = pts[pts.length - 1];
  const endCap = new THREE.Mesh(capGeo, mat);
  endCap.position.set(lastPt.x, yOffset, lastPt.z);
  routeGroup.add(endCap);
}

function createEndpointBeacon(position, colorHex) {
  const group = new THREE.Group();
  group.position.copy(position);

  const ringGeo = new THREE.RingGeometry(0.32, 0.56, 32);
  ringGeo.rotateX(-Math.PI / 2);
  const ringMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.y = 0.06;
  group.add(ring);

  const pulseGeo = new THREE.RingGeometry(0.55, 0.72, 32);
  pulseGeo.rotateX(-Math.PI / 2);
  const pulseMat = new THREE.MeshBasicMaterial({
    color: colorHex,
    side: THREE.DoubleSide,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
  });
  const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
  pulseRing.position.y = 0.05;
  pulseRing.name = 'pulseRing';
  group.add(pulseRing);

  return group;
}

function disposeGroupChildren(group) {
  const disposedGeos = new Set();
  const disposedMats = new Set();

  while (group.children.length > 0) {
    const child = group.children[0];
    group.remove(child);
    child.traverse((obj) => {
      if (obj.geometry && !disposedGeos.has(obj.geometry)) {
        disposedGeos.add(obj.geometry);
        obj.geometry.dispose();
      }
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!disposedMats.has(m)) {
            disposedMats.add(m);
            m.dispose();
          }
        }
      }
    });
  }
}

function clearRouteVisuals() {
  disposeGroupChildren(routeGroup);
  if (state.arrowTexture) {
    state.arrowTexture.dispose();
    state.arrowTexture = null;
  }
  state.startBeacon = null;
  state.goalBeacon = null;
  state.currentPathIds = [];
}

// 11. 3Dピン強調・カメラピッチアウト・カード3段階ステート制御
function updateLabelHighlights(fromId, toId) {
  for (const [id, labelObj] of state.labelObjects.entries()) {
    const el = labelObj.element;
    el.classList.remove('is-start', 'is-goal');
    const roleEl = el.querySelector('.pin-role');
    if (id === fromId && id === toId) {
      el.classList.add('is-goal');
      roleEl.textContent = '出発・目的';
      roleEl.hidden = false;
    } else if (id === fromId) {
      el.classList.add('is-start');
      roleEl.textContent = '出発';
      roleEl.hidden = false;
    } else if (id === toId) {
      el.classList.add('is-goal');
      roleEl.textContent = '目的地';
      roleEl.hidden = false;
    } else {
      roleEl.textContent = '';
      roleEl.hidden = true;
    }
  }
}

function setSearchPins(destIds) {
  state.pinnedSearchIds = new Set(destIds);
  for (const [id, labelObj] of state.labelObjects.entries()) {
    labelObj.element.classList.toggle('is-search-hit', state.pinnedSearchIds.has(id));
  }
}

function clearSearchPins() {
  if (state.pinnedSearchIds.size === 0) return;
  state.pinnedSearchIds.clear();
  for (const labelObj of state.labelObjects.values()) {
    labelObj.element.classList.remove('is-search-hit');
  }
}

function frameDestinationsWithPitchOut(dests) {
  if (!dests || dests.length === 0) return;
  if (state.viewMode === 'eye') {
    setViewMode('overview');
  }
  if (routeEditor.enabled) return;

  const box = new THREE.Box3();
  let count = 0;
  for (const d of dests) {
    const pos = state.nodePositions.get(d.id);
    if (!pos) continue;
    box.expandByPoint(pos);
    count += 1;
  }
  if (count === 0) return;

  if (state.fromId) {
    const fromPos = state.nodePositions.get(state.fromId);
    if (fromPos) box.expandByPoint(fromPos);
  }

  const target = box.getCenter(new THREE.Vector3());
  target.y = state.estimatedFloorY;

  const span = box.getSize(new THREE.Vector3());
  const horizSpan = Math.max(span.x, span.z, 14);

  const pullBackX = Math.max(22, horizSpan * 0.95);
  const heightY = Math.max(26, horizSpan * 1.15);

  const endPos = new THREE.Vector3(
    target.x - pullBackX,
    state.estimatedFloorY + heightY,
    target.z
  );

  state.cameraTransition = {
    startPos: camera.position.clone(),
    endPos,
    startTarget: controls.target.clone(),
    endTarget: target,
    elapsed: 0,
    duration: 0.6,
  };
}

function hideAllDropdowns() {
  searchResultsEl.hidden = true;
  fromResultsEl.hidden = true;
  toResultsEl.hidden = true;
}

function hidePinConfirmBar() {
  state.pendingPinDestId = '';
  if (pinConfirmBar) {
    pinConfirmBar.hidden = true;
  }
}

/**
 * ルート表示中に3Dピンをタップした際、誤タッチで目的地を即上書きせず確認バーを出す
 */
function showPinConfirmBar(dest) {
  if (!dest || !pinConfirmBar) return;
  state.pendingPinDestId = dest.id;
  pinConfirmNameEl.textContent = dest.name;
  pinConfirmBar.hidden = false;
}

/**
 * 左上カードの3段階ステートを切り替える
 * - 'search': 初期検索モード（検索バー1本＋ワンタップチップ）
 * - 'detail': 施設詳細モード（検索バー＋施設名・フロア・場所＋「ルート・案内」ボタン）
 * - 'route' : ルート検索モード（最初の検索バーを消し、出発・目的の2本検索バー）
 */
function setCardMode(mode) {
  state.cardMode = mode;
  hideAllDropdowns();
  hidePinConfirmBar();

  if (mode === 'search') {
    searchBox.hidden = false;
    placeDetailEl.hidden = true;
    routePanel.hidden = true;
    quickChipsEl.hidden = false;
  } else if (mode === 'detail') {
    searchBox.hidden = false;
    placeDetailEl.hidden = false;
    routePanel.hidden = true;
    quickChipsEl.hidden = false;
  } else if (mode === 'route') {
    searchBox.hidden = true;
    placeDetailEl.hidden = true;
    routePanel.hidden = false;
    quickChipsEl.hidden = true;
  }
}

/**
 * "1F" などの表記を表示用の "1階" 表記に変換する
 */
function formatFloorDisplay(floor) {
  if (!floor) return state.mapData?.floor?.name || '1階';
  const normalized = String(floor).trim();
  const bMatch = /^B(\d+)F$/i.exec(normalized);
  if (bMatch) return `地下${bMatch[1]}階`;
  const fMatch = /^(\d+)F$/i.exec(normalized);
  if (fMatch) return `${fMatch[1]}階`;
  return normalized;
}

/**
 * 状態②：指定した施設の詳細カードを開き、3Dマップ上でピン強調する
 */
function openPlaceDetail(dest, { pitchOut = false } = {}) {
  if (!dest) return;
  navColumn.hidden = false;
  navReopenBtn.hidden = true;

  state.inspectedDestId = dest.id;
  placeDetailNameEl.textContent = dest.name;
  placeDetailFloorEl.textContent = formatFloorDisplay(dest.floor);
  placeDetailAreaEl.textContent = dest.area || '-';

  searchInput.value = dest.name;
  searchClearBtn.hidden = false;

  setCardMode('detail');
  setSearchPins([dest.id]);
  if (pitchOut) {
    frameDestinationsWithPitchOut([dest]);
  }
}

function syncRouteInputTexts() {
  const fromDest = state.fromId ? state.destinationsById.get(state.fromId) : null;
  const toDest = state.toId ? state.destinationsById.get(state.toId) : null;
  fromInput.value = fromDest ? fromDest.name : '';
  fromClearBtn.hidden = !fromInput.value;
  toInput.value = toDest ? toDest.name : '';
  toClearBtn.hidden = !toInput.value;
}

/**
 * 状態③：ルート案内モード（出発・目的の2本検索）へ移行する
 */
function enterRouteModeWithDestination(dest) {
  if (dest) {
    state.toId = dest.id;
  }
  clearSearchPins();
  setCardMode('route');
  syncRouteInputTexts();
  updateRoute();

  if (!state.fromId) {
    fromInput.focus();
  }
}

function syncUrlParams(fromId, toId) {
  const url = new URL(window.location.href);
  if (fromId) {
    url.searchParams.set('from', fromId);
  } else {
    url.searchParams.delete('from');
  }
  if (toId) {
    url.searchParams.set('to', toId);
  } else {
    url.searchParams.delete('to');
  }
  window.history.replaceState({}, '', url);
}

function renderRouteVisualsOnly(fromId, toId) {
  const preservedPath = [...state.currentPathIds];
  clearRouteVisuals();
  const theme = getActiveTheme();

  if (fromId === toId) {
    const pos = state.nodePositions.get(fromId);
    if (pos) {
      state.goalBeacon = createEndpointBeacon(
        new THREE.Vector3(pos.x, state.estimatedFloorY, pos.z),
        theme.sameBeaconColor
      );
      routeGroup.add(state.goalBeacon);
    }
    return;
  }

  if (preservedPath.length < 2) return;
  state.currentPathIds = preservedPath;

  const floorArrowY = state.estimatedFloorY + 0.05;
  const worldPoints = preservedPath.map((id) => {
    const p = state.nodePositions.get(id);
    return new THREE.Vector3(p.x, floorArrowY, p.z);
  });

  const curvePath = buildRouteCurvePath(worldPoints, 0.45);
  addFloorRouteLine(curvePath, floorArrowY);

  const startPos = state.nodePositions.get(fromId);
  const goalPos = state.nodePositions.get(toId);
  if (startPos) {
    state.startBeacon = createEndpointBeacon(
      new THREE.Vector3(startPos.x, state.estimatedFloorY, startPos.z),
      theme.startBeaconColor
    );
    routeGroup.add(state.startBeacon);
  }
  if (goalPos) {
    state.goalBeacon = createEndpointBeacon(
      new THREE.Vector3(goalPos.x, state.estimatedFloorY, goalPos.z),
      theme.goalBeaconColor
    );
    routeGroup.add(state.goalBeacon);
  }
}

function updateRoute() {
  clearRouteVisuals();

  const fromId = state.fromId;
  const toId = state.toId;

  updateLabelHighlights(fromId, toId);
  syncUrlParams(fromId, toId);

  if (!fromId || !toId || !state.graph) {
    routeSummary.hidden = true;
    railCamera.setRoute({ pathIds: [] });
    if (state.viewMode === 'eye') setViewMode('overview');
    return;
  }

  const toDest = state.destinationsById.get(toId);

  if (fromId === toId) {
    renderRouteVisualsOnly(fromId, toId);
    routeDistanceEl.textContent = '0 m';
    routeSummary.hidden = false;
    railCamera.setRoute({ pathIds: [] });
    if (state.viewMode === 'eye') setViewMode('overview');
    return;
  }

  const result = findShortestPath(state.graph, fromId, toId);
  if (!result) {
    routeDistanceEl.textContent = '経路が見つかりません';
    routeSummary.hidden = false;
    railCamera.setRoute({ pathIds: [] });
    if (state.viewMode === 'eye') setViewMode('overview');
    return;
  }

  state.currentPathIds = result.path;
  renderRouteVisualsOnly(fromId, toId);

  const distRounded = Math.round(result.distance);
  routeDistanceEl.textContent = `距離 約 ${distRounded} m`;
  routeSummary.hidden = false;

  const goalRoomCenter = toDest?.roomId
    ? state.roomCenters.get(toDest.roomId) || null
    : null;

  railCamera.setRoute({
    pathIds: result.path,
    nodePositions: state.nodePositions,
    destinationsById: state.destinationsById,
    goalObjectPos: goalRoomCenter,
    eyeHeightY: state.estimatedFloorY + 1.55,
  });
}

function resetCameraView() {
  state.cameraTransition = null;
  const { buildingMaxDim: maxDim } = state;
  const { position, target } = getOverviewFraming();
  controls.target.copy(target);
  camera.position.copy(position);
  camera.near = Math.max(0.1, maxDim / 1000);
  camera.far = maxDim * 15;
  camera.updateProjectionMatrix();
  controls.update();
}

// 12. 3D丸アイコンピン生成＆オクルージョン判定
function createDestinationLabels(destinations) {
  for (const dest of destinations) {
    const destPos = state.nodePositions.get(dest.id);
    if (!destPos) continue;

    const roomCenter = dest.roomId ? state.roomCenters.get(dest.roomId) : null;
    const labelPos = roomCenter
      ? new THREE.Vector3(roomCenter.x, destPos.y + 1.25, roomCenter.z)
      : new THREE.Vector3(destPos.x, destPos.y + 1.25, destPos.z);

    const iconSpec = getDestinationIconSpec(dest);

    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'map-pin';
    el.dataset.destId = dest.id;
    el.setAttribute('aria-label', dest.name);
    el.style.setProperty('--pin-color', iconSpec.color);
    el.innerHTML = `
      <span class="pin-tooltip">
        <span class="pin-role" hidden></span>
        <span class="pin-name"></span>
      </span>
      <span class="pin-circle">${iconSpec.svg}</span>
      <span class="pin-tail" aria-hidden="true"></span>
    `;
    el.querySelector('.pin-name').textContent = dest.name;

    // スワイプ・ドラッグ中の誤タップを防ぐため、押下位置からの移動距離を判定する
    let pinDownX = 0;
    let pinDownY = 0;
    let pinDragged = false;

    el.addEventListener('pointerdown', (e) => {
      pinDownX = e.clientX;
      pinDownY = e.clientY;
      pinDragged = false;
    });

    el.addEventListener('pointermove', (e) => {
      if (Math.hypot(e.clientX - pinDownX, e.clientY - pinDownY) > 8) {
        pinDragged = true;
      }
    });

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (pinDragged || routeEditor.enabled) return;
      // 目線カメラモード中は周囲見渡し操作の誤タップを防ぐためピン変更を無効化
      if (state.viewMode === 'eye') return;

      // ルート案内モード中は誤タッチで目的地が勝手に変わらないよう確認バーを表示
      if (state.cardMode === 'route') {
        if (navColumn.hidden) {
          navColumn.hidden = false;
          navReopenBtn.hidden = true;
        }
        showPinConfirmBar(dest);
        return;
      }

      openPlaceDetail(dest, { pitchOut: false });
    });

    const labelObj = new CSS2DObject(el);
    labelObj.position.copy(labelPos);
    labelGroup.add(labelObj);
    state.labelObjects.set(dest.id, labelObj);

    const probePoints = [labelPos.clone()];
    const frontProbe = new THREE.Vector3(destPos.x, destPos.y + 1.15, destPos.z);
    if (frontProbe.distanceTo(labelPos) > 0.25) {
      probePoints.push(frontProbe);
    }
    const ownMeshes = dest.roomId
      ? state.roomMeshesById.get(dest.roomId) || new Set()
      : new Set();

    state.labelMeta.set(dest.id, {
      labelObj,
      probePoints,
      ownMeshes,
    });
  }
}

const occlusionRaycaster = new THREE.Raycaster();
const occlusionFrustum = new THREE.Frustum();
const occlusionProjScreenMatrix = new THREE.Matrix4();
const occlusionDir = new THREE.Vector3();
const lastOcclusionCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
const lastOcclusionCamQuat = new THREE.Quaternion();
let lastOcclusionClipKey = '';
let occlusionElapsed = 0;

function updateLabelOcclusion(force = false) {
  if (!labelGroup.visible || state.labelMeta.size === 0 || state.occluderMeshes.length === 0) {
    return;
  }

  const clipEnabled = clipToggle.checked && state.viewMode !== 'eye';
  const clipKey = `${clipEnabled ? 1 : 0}:${clipPlane.constant.toFixed(2)}:${state.viewMode}`;

  if (!force) {
    const posMoved = camera.position.distanceToSquared(lastOcclusionCamPos) > 1e-4;
    const quatDot = Math.abs(camera.quaternion.dot(lastOcclusionCamQuat));
    const rotMoved = 1 - quatDot > 1e-5;
    if (!posMoved && !rotMoved && clipKey === lastOcclusionClipKey) {
      return;
    }
  }

  lastOcclusionCamPos.copy(camera.position);
  lastOcclusionCamQuat.copy(camera.quaternion);
  lastOcclusionClipKey = clipKey;

  camera.updateMatrixWorld();
  occlusionProjScreenMatrix.multiplyMatrices(
    camera.projectionMatrix,
    camera.matrixWorldInverse
  );
  occlusionFrustum.setFromProjectionMatrix(occlusionProjScreenMatrix);

  for (const meta of state.labelMeta.values()) {
    const el = meta.labelObj.element;

    if (!occlusionFrustum.containsPoint(meta.labelObj.position)) {
      el.classList.add('is-occluded');
      continue;
    }

    let visible = false;
    for (const pt of meta.probePoints) {
      occlusionDir.subVectors(pt, camera.position);
      const dist = occlusionDir.length();
      if (dist < 0.25) {
        visible = true;
        break;
      }

      occlusionDir.divideScalar(dist);
      occlusionRaycaster.set(camera.position, occlusionDir);
      occlusionRaycaster.near = 0.05;
      occlusionRaycaster.far = Math.max(0.06, dist - 0.12);

      const hits = occlusionRaycaster.intersectObjects(state.occluderMeshes, false);

      let blocked = false;
      for (const hit of hits) {
        if (meta.ownMeshes.has(hit.object)) continue;
        if (clipEnabled && hit.point.y > clipPlane.constant + 0.02) continue;
        const mat = Array.isArray(hit.object.material)
          ? hit.object.material[0]
          : hit.object.material;
        if (mat && mat.transparent && mat.opacity < 0.25) continue;

        blocked = true;
        break;
      }

      if (!blocked) {
        visible = true;
        break;
      }
    }

    el.classList.toggle('is-occluded', !visible);
  }
}

function rebuildDebugVisuals() {
  disposeGroupChildren(debugGroup);

  const sphereRadius = Math.max(0.32, Math.min(0.52, state.buildingMaxDim * 0.0085));
  const sphereGeo = new THREE.SphereGeometry(sphereRadius, 18, 18);
  const destMat = new THREE.MeshStandardMaterial({
    color: 0xff3b30,
    emissive: 0x661111,
    roughness: 0.3,
  });
  const wpMat = new THREE.MeshStandardMaterial({
    color: 0x34c759,
    emissive: 0x114422,
    roughness: 0.3,
  });

  const markerMeshes = [];

  for (const [id, pos] of state.nodePositions.entries()) {
    const isDest = id.startsWith('dest_');
    const sphere = new THREE.Mesh(sphereGeo, isDest ? destMat : wpMat);
    sphere.position.copy(pos);
    sphere.userData = { nodeId: id };
    debugGroup.add(sphere);
    markerMeshes.push(sphere);
  }

  // 全グラフエッジを太めの立体バーで描画（WebGLのLineは1px固定で見えにくいためメッシュ化）
  const edges = state.mapData?.edges || [];
  const edgeGeo = new THREE.BoxGeometry(0.24, 0.06, 1);
  const edgeMat = new THREE.MeshBasicMaterial({
    color: 0x16a34a,
    transparent: true,
    opacity: 0.92,
  });
  const midPt = new THREE.Vector3();
  const targetPt = new THREE.Vector3();

  for (const [a, b] of edges) {
    const posA = state.nodePositions.get(a);
    const posB = state.nodePositions.get(b);
    if (!posA || !posB) continue;

    const len = posA.distanceTo(posB);
    if (len < 0.01) continue;

    midPt.addVectors(posA, posB).multiplyScalar(0.5);
    midPt.y += 0.08;
    targetPt.set(posB.x, posB.y + 0.08, posB.z);

    const bar = new THREE.Mesh(edgeGeo, edgeMat);
    bar.position.copy(midPt);
    bar.scale.set(1, 1, len);
    bar.lookAt(targetPt);
    debugGroup.add(bar);
  }

  routeEditor.setNodeMarkerMeshes(markerMeshes);
}

// 13. 候補ドロップダウン共通レンダラー
function renderCandidateList(containerEl, results, onSelect) {
  containerEl.innerHTML = '';

  if (results.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'search-empty';
    empty.textContent = '該当する施設が見つかりません';
    containerEl.appendChild(empty);
    containerEl.hidden = false;
    return;
  }

  for (const item of results) {
    const { dest, distance, isCurrent, isNearest } = item;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'search-result-item';
    btn.setAttribute('role', 'option');

    const mainCol = document.createElement('span');
    mainCol.className = 'search-result-main';

    const titleRow = document.createElement('span');
    titleRow.className = 'search-result-title';
    titleRow.textContent = dest.name;

    if (isNearest) {
      const nearestBadge = document.createElement('span');
      nearestBadge.className = 'search-nearest-badge';
      nearestBadge.textContent = '最寄り';
      titleRow.appendChild(nearestBadge);
    }

    const subText = [
      dest.floor ? formatFloorDisplay(dest.floor) : '',
      dest.area,
    ]
      .filter(Boolean)
      .join(' ');
    const metaRow = document.createElement('span');
    metaRow.className = 'search-result-meta';
    metaRow.textContent = subText || dest.category || '';

    mainCol.appendChild(titleRow);
    mainCol.appendChild(metaRow);
    btn.appendChild(mainCol);

    if (isCurrent || distance !== null) {
      const distEl = document.createElement('span');
      distEl.className = 'search-result-dist';
      distEl.textContent = isCurrent ? '0 m' : `約 ${Math.round(distance)} m`;
      btn.appendChild(distEl);
    }

    // マウス操作時は blur を防ぎ、スマホタッチ時は縦スクロールを妨げないよう click で選択する
    btn.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse') {
        e.preventDefault();
      }
    });

    btn.addEventListener('click', () => {
      onSelect(dest);
    });

    containerEl.appendChild(btn);
  }

  containerEl.hidden = false;
}

// 14. 初期検索バー & 施設詳細 & ワンタップチップのイベント
let isMainSearchComposing = false;
let lastMainSearchResults = [];
let searchPitchTimer = null;

function cancelSearchPitchTimer() {
  if (searchPitchTimer) {
    clearTimeout(searchPitchTimer);
    searchPitchTimer = null;
  }
}

function pinAndPitchOutMatches(results) {
  const currentFloor = (state.mapData?.floor?.id || '1F').toLowerCase();
  const sameFloorDests = results
    .map((r) => r.dest)
    .filter((d) => !d.floor || d.floor.toLowerCase() === currentFloor);

  if (sameFloorDests.length === 0) {
    clearSearchPins();
    return;
  }

  setSearchPins(sameFloorDests.map((d) => d.id));
  frameDestinationsWithPitchOut(sameFloorDests);
}

function runMainSearch({ pitchOut = false } = {}) {
  cancelSearchPitchTimer();
  const raw = searchInput.value;
  searchClearBtn.hidden = raw.length === 0;

  if (!state.searcher || raw.normalize('NFKC').trim() === '') {
    lastMainSearchResults = [];
    searchResultsEl.hidden = true;
    clearSearchPins();
    if (state.cardMode === 'detail') {
      setCardMode('search');
    }
    return [];
  }

  const results = state.searcher.search(raw, {
    graph: state.graph,
    fromId: state.fromId,
  });
  lastMainSearchResults = results;
  renderCandidateList(searchResultsEl, results, (dest) => {
    openPlaceDetail(dest, { pitchOut: false });
  });

  if (results.length > 0) {
    const currentFloor = (state.mapData?.floor?.id || '1F').toLowerCase();
    const sameFloorIds = results
      .map((r) => r.dest)
      .filter((d) => !d.floor || d.floor.toLowerCase() === currentFloor)
      .map((d) => d.id);
    setSearchPins(sameFloorIds);
    if (pitchOut) {
      pinAndPitchOutMatches(results);
    } else if (sameFloorIds.length >= 2) {
      searchPitchTimer = setTimeout(() => {
        if (lastMainSearchResults === results) {
          pinAndPitchOutMatches(results);
        }
      }, 500);
    }
  } else {
    clearSearchPins();
  }

  return results;
}

searchInput.addEventListener('compositionstart', () => {
  isMainSearchComposing = true;
});

searchInput.addEventListener('compositionend', () => {
  isMainSearchComposing = false;
  runMainSearch();
});

searchInput.addEventListener('input', () => {
  if (!isMainSearchComposing) {
    runMainSearch();
  } else {
    searchClearBtn.hidden = searchInput.value.length === 0;
  }
});

searchInput.addEventListener('focus', () => {
  if (!state.searcher) return;
  if (searchInput.value.normalize('NFKC').trim() !== '') {
    runMainSearch();
  } else {
    const all = state.searcher.listAll({
      graph: state.graph,
      fromId: state.fromId,
      prioritizeEntrance: !state.fromId,
    });
    lastMainSearchResults = all;
    renderCandidateList(searchResultsEl, all, (dest) => {
      openPlaceDetail(dest, { pitchOut: false });
    });
  }
});

searchInput.addEventListener('keydown', (e) => {
  if (e.isComposing || isMainSearchComposing) return;
  if (e.key === 'Enter' && lastMainSearchResults.length > 0) {
    e.preventDefault();
    if (lastMainSearchResults.length === 1) {
      openPlaceDetail(lastMainSearchResults[0].dest, { pitchOut: true });
    } else {
      pinAndPitchOutMatches(lastMainSearchResults);
    }
  } else if (e.key === 'Escape') {
    searchResultsEl.hidden = true;
    searchInput.blur();
  }
});

searchClearBtn.addEventListener('click', () => {
  cancelSearchPitchTimer();
  searchInput.value = '';
  searchClearBtn.hidden = true;
  lastMainSearchResults = [];
  searchResultsEl.hidden = true;
  clearSearchPins();
  setCardMode('search');
  searchInput.focus();
});

for (const chipBtn of quickChipBtns) {
  chipBtn.addEventListener('click', () => {
    const query = chipBtn.dataset.chipQuery || '';
    searchInput.value = query;
    searchClearBtn.hidden = query.length === 0;
    const results = state.searcher
      ? state.searcher.search(query, {
          graph: state.graph,
          fromId: state.fromId,
        })
      : [];
    lastMainSearchResults = results;

    if (results.length === 1) {
      openPlaceDetail(results[0].dest, { pitchOut: false });
    } else if (results.length >= 2) {
      setCardMode('search');
      renderCandidateList(searchResultsEl, results, (dest) => {
        openPlaceDetail(dest, { pitchOut: false });
      });
      pinAndPitchOutMatches(results);
    } else {
      setCardMode('search');
      renderCandidateList(searchResultsEl, results, () => {});
      clearSearchPins();
    }
  });
}

// 施設詳細カードの「ルート・案内」ボタン → 出発・目的の2本検索モードへ移行
startRouteBtn.addEventListener('click', () => {
  const dest = state.destinationsById.get(state.inspectedDestId);
  enterRouteModeWithDestination(dest);
});

// ルート検索モードの「← 検索に戻る」ボタン
routeBackBtn.addEventListener('click', () => {
  if (state.viewMode === 'eye') {
    setViewMode('overview');
  }
  state.fromId = '';
  state.toId = '';
  state.inspectedDestId = '';
  searchInput.value = '';
  searchClearBtn.hidden = true;
  clearSearchPins();
  syncRouteInputTexts();
  updateRoute();
  setCardMode('search');
});

// 15. 出発・目的の2つのフリーワード検索入力欄をセットアップ
function setupRouteSearchField({
  inputEl,
  clearBtnEl,
  resultsEl,
  getOwnId,
  getOtherId,
  setOwnId,
  isFromField = false,
}) {
  let composing = false;
  let lastResults = [];
  let touchingDropdown = false;

  // スマホでサジェスト内をスクロール操作している最中に blur でリストが閉じないようにする
  resultsEl.addEventListener('pointerdown', () => {
    touchingDropdown = true;
  });

  const getCurrentName = () => {
    const id = getOwnId();
    return id ? state.destinationsById.get(id)?.name || '' : '';
  };

  const selectDest = (dest) => {
    touchingDropdown = false;
    setOwnId(dest.id);
    inputEl.value = dest.name;
    clearBtnEl.hidden = false;
    resultsEl.hidden = true;
    clearSearchPins();
    hidePinConfirmBar();
    updateRoute();
  };

  const runFieldSearch = ({ showAllIfMatchesSelected = false } = {}) => {
    if (!state.searcher) return;
    const raw = inputEl.value;
    clearBtnEl.hidden = raw.length === 0;
    const trimmed = raw.normalize('NFKC').trim();
    const otherId = getOtherId();

    let results;
    if (!trimmed || (showAllIfMatchesSelected && trimmed === getCurrentName())) {
      // 出発が空のとき、または出発・目的ともに空のときは「正面玄関」を最上位に表示
      const shouldPrioritizeEntrance = isFromField
        ? !getOwnId()
        : !state.fromId && !state.toId;
      results = state.searcher.listAll({
        graph: state.graph,
        fromId: otherId,
        prioritizeEntrance: shouldPrioritizeEntrance,
      });
    } else {
      results = state.searcher.search(raw, {
        graph: state.graph,
        fromId: otherId,
      });
    }

    lastResults = results;
    renderCandidateList(resultsEl, results, selectDest);
  };

  inputEl.addEventListener('compositionstart', () => {
    composing = true;
  });

  inputEl.addEventListener('compositionend', () => {
    composing = false;
    runFieldSearch();
  });

  inputEl.addEventListener('input', () => {
    if (!composing) {
      runFieldSearch();
    } else {
      clearBtnEl.hidden = inputEl.value.length === 0;
    }
  });

  inputEl.addEventListener('focus', () => {
    touchingDropdown = false;
    if (resultsEl === fromResultsEl) toResultsEl.hidden = true;
    if (resultsEl === toResultsEl) fromResultsEl.hidden = true;
    runFieldSearch({ showAllIfMatchesSelected: true });
  });

  inputEl.addEventListener('keydown', (e) => {
    if (e.isComposing || composing) return;
    if (e.key === 'Enter' && lastResults.length > 0) {
      e.preventDefault();
      selectDest(lastResults[0].dest);
      inputEl.blur();
    } else if (e.key === 'Escape') {
      resultsEl.hidden = true;
      inputEl.value = getCurrentName();
      clearBtnEl.hidden = !inputEl.value;
      inputEl.blur();
    }
  });

  inputEl.addEventListener('blur', () => {
    setTimeout(() => {
      // ドロップダウン内をタッチ／スクロール中の blur では閉じない
      if (touchingDropdown) {
        touchingDropdown = false;
        return;
      }
      if (document.activeElement !== inputEl) {
        resultsEl.hidden = true;
        inputEl.value = getCurrentName();
        clearBtnEl.hidden = !inputEl.value;
      }
    }, 150);
  });

  clearBtnEl.addEventListener('click', () => {
    setOwnId('');
    inputEl.value = '';
    clearBtnEl.hidden = true;
    hidePinConfirmBar();
    updateRoute();
    inputEl.focus();
  });
}

setupRouteSearchField({
  inputEl: fromInput,
  clearBtnEl: fromClearBtn,
  resultsEl: fromResultsEl,
  getOwnId: () => state.fromId,
  getOtherId: () => state.toId,
  setOwnId: (id) => {
    state.fromId = id;
  },
  isFromField: true,
});

setupRouteSearchField({
  inputEl: toInput,
  clearBtnEl: toClearBtn,
  resultsEl: toResultsEl,
  getOwnId: () => state.toId,
  getOtherId: () => state.fromId,
  setOwnId: (id) => {
    state.toId = id;
  },
  isFromField: false,
});

// 誤タッチ防止の確認バー操作（ルート案内中に別ピンを押したとき）
pinConfirmFromBtn.addEventListener('click', () => {
  if (!state.pendingPinDestId) return;
  state.fromId = state.pendingPinDestId;
  hidePinConfirmBar();
  clearSearchPins();
  syncRouteInputTexts();
  updateRoute();
});

pinConfirmToBtn.addEventListener('click', () => {
  if (!state.pendingPinDestId) return;
  state.toId = state.pendingPinDestId;
  hidePinConfirmBar();
  clearSearchPins();
  syncRouteInputTexts();
  updateRoute();
});

pinConfirmCancelBtn.addEventListener('click', () => {
  hidePinConfirmBar();
});

swapBtn.addEventListener('click', () => {
  const tmp = state.fromId;
  state.fromId = state.toId;
  state.toId = tmp;
  syncRouteInputTexts();
  updateRoute();
});

// 外側クリックでドロップダウン・確認バーを閉じる
document.addEventListener('pointerdown', (e) => {
  if (!searchBox.contains(e.target) && !e.target.closest('#quick-chips')) {
    searchResultsEl.hidden = true;
  }
  if (!fromBox.contains(e.target)) {
    fromResultsEl.hidden = true;
  }
  if (!toBox.contains(e.target)) {
    toResultsEl.hidden = true;
  }
  if (
    pinConfirmBar &&
    !pinConfirmBar.hidden &&
    !pinConfirmBar.contains(e.target) &&
    !e.target.closest('.map-pin')
  ) {
    hidePinConfirmBar();
  }
});

// --- カード開閉ボタン ---
navCollapseBtn.addEventListener('click', () => {
  navColumn.hidden = true;
  navReopenBtn.hidden = false;
  hideAllDropdowns();
});

navReopenBtn.addEventListener('click', () => {
  navColumn.hidden = false;
  navReopenBtn.hidden = true;
});

// --- ユーティリティ・マップ操作補助ボタン・Aboutモーダル・モード切替・開発パネルイベント ---
const _tempOffset = new THREE.Vector3();
const _tempSpherical = new THREE.Spherical();
let lastTiltBtnLabel = '';

/**
 * 全体マップでの移動範囲を建物周辺に制限する（迷子防止ガード）
 */
function clampOverviewTarget() {
  if (!state.panBounds || routeEditor.enabled) return;
  const { minX, maxX, minZ, maxZ } = state.panBounds;
  const tx = THREE.MathUtils.clamp(controls.target.x, minX, maxX);
  const ty = state.estimatedFloorY;
  const tz = THREE.MathUtils.clamp(controls.target.z, minZ, maxZ);
  const dx = tx - controls.target.x;
  const dy = ty - controls.target.y;
  const dz = tz - controls.target.z;
  if (Math.abs(dx) > 1e-5 || Math.abs(dy) > 1e-5 || Math.abs(dz) > 1e-5) {
    controls.target.set(tx, ty, tz);
    camera.position.x += dx;
    camera.position.y += dy;
    camera.position.z += dz;
  }
}

/**
 * 現在のカメラ位置（または進行中の球面アニメーション終点）から球面座標を取得する
 */
function getCurrentOrPlannedSpherical() {
  if (state.cameraTransition?.type === 'spherical') {
    const tr = state.cameraTransition;
    return {
      radius: tr.endRadius,
      phi: tr.endPhi,
      theta: tr.endTheta,
    };
  }
  _tempOffset.subVectors(camera.position, controls.target);
  _tempSpherical.setFromVector3(_tempOffset);
  return {
    radius: _tempSpherical.radius,
    phi: _tempSpherical.phi,
    theta: _tempSpherical.theta,
  };
}

function startSphericalTransition({ endRadius, endPhi, endTheta, duration = 0.3 }) {
  _tempOffset.subVectors(camera.position, controls.target);
  _tempSpherical.setFromVector3(_tempOffset);

  const clampedRadius = THREE.MathUtils.clamp(
    endRadius,
    controls.minDistance,
    controls.maxDistance
  );
  const clampedPhi = THREE.MathUtils.clamp(
    endPhi,
    controls.minPolarAngle,
    controls.maxPolarAngle
  );

  state.cameraTransition = {
    type: 'spherical',
    target: controls.target.clone(),
    startRadius: _tempSpherical.radius,
    endRadius: clampedRadius,
    startPhi: _tempSpherical.phi,
    endPhi: clampedPhi,
    startTheta: _tempSpherical.theta,
    endTheta,
    elapsed: 0,
    duration,
  };
}

function syncTiltButtonLabel() {
  if (!mapTiltBtn || state.viewMode === 'eye') return;
  _tempOffset.subVectors(camera.position, controls.target);
  const r = _tempOffset.length();
  if (r < 1e-4) return;
  const phi = Math.acos(THREE.MathUtils.clamp(_tempOffset.y / r, -1, 1));
  const nextLabel = phi < THREE.MathUtils.degToRad(15) ? '3D' : '2D';
  if (nextLabel !== lastTiltBtnLabel) {
    lastTiltBtnLabel = nextLabel;
    mapTiltBtn.textContent = nextLabel;
    mapTiltBtn.setAttribute(
      'aria-label',
      nextLabel === '3D' ? '斜め（3D）視点に切り替え' : '真上（2D）視点に切り替え'
    );
  }
}

mapZoomInBtn?.addEventListener('click', () => {
  if (state.viewMode !== 'overview') return;
  const cur = getCurrentOrPlannedSpherical();
  startSphericalTransition({
    endRadius: cur.radius * 0.78,
    endPhi: cur.phi,
    endTheta: cur.theta,
    duration: 0.25,
  });
});

mapZoomOutBtn?.addEventListener('click', () => {
  if (state.viewMode !== 'overview') return;
  const cur = getCurrentOrPlannedSpherical();
  startSphericalTransition({
    endRadius: cur.radius * 1.28,
    endPhi: cur.phi,
    endTheta: cur.theta,
    duration: 0.25,
  });
});

mapTiltBtn?.addEventListener('click', () => {
  if (state.viewMode !== 'overview' || routeEditor.enabled) return;
  const cur = getCurrentOrPlannedSpherical();
  const isTopDown = cur.phi < THREE.MathUtils.degToRad(15);
  const nextPhi = isTopDown
    ? THREE.MathUtils.degToRad(46)
    : THREE.MathUtils.degToRad(3);
  startSphericalTransition({
    endRadius: cur.radius,
    endPhi: nextPhi,
    endTheta: cur.theta,
    duration: 0.36,
  });
});

mapRotateBtn?.addEventListener('click', () => {
  if (state.viewMode !== 'overview' || routeEditor.enabled) return;
  const cur = getCurrentOrPlannedSpherical();
  startSphericalTransition({
    endRadius: cur.radius,
    endPhi: cur.phi,
    endTheta: cur.theta + Math.PI / 2,
    duration: 0.34,
  });
});

resetViewBtn.addEventListener('click', () => {
  if (routeEditor.enabled) {
    const { buildingMin: min, buildingCenter: center, buildingSize: size, estimatedFloorY } = state;
    const focusX = min.x + size.x * 0.28;
    controls.target.set(focusX, estimatedFloorY, center.z);
    camera.position.set(focusX - 0.05, estimatedFloorY + Math.max(size.x * 0.65, size.z * 1.15), center.z);
    controls.update();
  } else {
    resetCameraView();
  }
});

// 「このアプリについて」モーダル開閉
function openAboutModal() {
  aboutModal.hidden = false;
}

function closeAboutModal() {
  aboutModal.hidden = true;
}

aboutBtn.addEventListener('click', openAboutModal);
aboutCloseBtn.addEventListener('click', closeAboutModal);
aboutModal.addEventListener('click', (e) => {
  if (e.target === aboutModal) {
    closeAboutModal();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !aboutModal.hidden) {
    closeAboutModal();
  }
});

// デバッグURL（?debug=1 / ?debug=true / ?debug）のときだけ開発ツールパネルを表示する
const bootParams = new URLSearchParams(window.location.search);
const isDebugMode =
  bootParams.has('debug') &&
  bootParams.get('debug') !== '0' &&
  bootParams.get('debug') !== 'false';
if (devPanel) {
  devPanel.hidden = !isDebugMode;
}

// 初回アクセス向け使い方ガイド（ⓘ内からいつでも再表示可能）
const guideTour = createGuideTour({
  onBeforeStart: () => {
    closeAboutModal();
    if (state.viewMode === 'eye') {
      setViewMode('overview');
    }
    navColumn.hidden = false;
    navReopenBtn.hidden = true;
    if (state.cardMode !== 'search') {
      setCardMode('search');
    }
  },
});

aboutOpenGuideBtn.addEventListener('click', () => {
  guideTour.start();
});

// 初回アクセス時のみ自動表示（?debug=1 でも同様に反映・URL指定ルート起動時は邪魔しない）
if (!bootParams.has('from') && !bootParams.has('to')) {
  requestAnimationFrame(() => {
    guideTour.startIfFirstVisit();
  });
}

modeOverviewBtn.addEventListener('click', () => setViewMode('overview'));
modeEyeBtn.addEventListener('click', () => setViewMode('eye'));

railPlayBtn.addEventListener('click', () => railCamera.togglePlay());
railNextBtn.addEventListener('click', () => railCamera.stepNext());
railPrevBtn.addEventListener('click', () => railCamera.stepPrev());
railCenterLookBtn.addEventListener('click', () => railCamera.resetLook());
railProgressEl.addEventListener('input', (e) => {
  const val = parseFloat(e.target.value) / 1000;
  railCamera.seekTo(val);
});

renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    if (state.viewMode !== 'eye') return;
    e.preventDefault();
    const dx = e.deltaMode === 1 ? e.deltaX * 18 : e.deltaX;
    const dy = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
    const clampedX = THREE.MathUtils.clamp(dx, -180, 180);
    const clampedY = THREE.MathUtils.clamp(dy, -180, 180);
    railCamera.adjustLook(-clampedX * 0.0042, -clampedY * 0.0032);
  },
  { passive: false }
);

let eyeLookDragActive = false;
let eyeLookLastX = 0;
let eyeLookLastY = 0;

renderer.domElement.addEventListener('pointerdown', (e) => {
  if (state.viewMode !== 'eye') return;
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  eyeLookDragActive = true;
  eyeLookLastX = e.clientX;
  eyeLookLastY = e.clientY;
  renderer.domElement.style.cursor = 'grabbing';
});

window.addEventListener('pointermove', (e) => {
  if (!eyeLookDragActive || state.viewMode !== 'eye') return;
  const dx = e.clientX - eyeLookLastX;
  const dy = e.clientY - eyeLookLastY;
  eyeLookLastX = e.clientX;
  eyeLookLastY = e.clientY;
  // スマホタッチは感度を落として滑らかに見渡せるようにする
  const isTouch = e.pointerType === 'touch';
  const yawSens = isTouch ? 0.0024 : 0.0045;
  const pitchSens = isTouch ? 0.0019 : 0.0035;
  railCamera.adjustLook(dx * yawSens, dy * pitchSens);
});

window.addEventListener('pointerup', () => {
  if (!eyeLookDragActive) return;
  eyeLookDragActive = false;
  if (state.viewMode === 'eye') {
    renderer.domElement.style.cursor = 'grab';
  }
});

window.addEventListener('keydown', (e) => {
  if (state.viewMode !== 'eye') return;
  if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') {
    e.preventDefault();
    railCamera.adjustLook(0.18, 0);
  } else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') {
    e.preventDefault();
    railCamera.adjustLook(-0.18, 0);
  } else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
    e.preventDefault();
    railCamera.adjustLook(0, 0.12);
  } else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') {
    e.preventDefault();
    railCamera.adjustLook(0, -0.12);
  } else if (e.key === 'r' || e.key === 'R') {
    railCamera.resetLook();
  }
});

// 標準の案Cライトテーマを適用
applyTheme(DEFAULT_THEME_ID);

clipToggle.addEventListener('change', (e) => {
  if (state.viewMode === 'eye') return;
  applyClippingEnabled(e.target.checked);
});

clipSlider.addEventListener('input', (e) => {
  setClipHeight(parseFloat(e.target.value));
});

clipResetBtn.addEventListener('click', () => {
  if (state.viewMode === 'eye') return;
  applyClippingEnabled(true);
  setClipHeight(state.defaultClipHeight);
});

debugToggle.addEventListener('change', (e) => {
  debugGroup.visible = e.target.checked;
});

labelToggle.addEventListener('change', (e) => {
  labelGroup.visible = e.target.checked;
  if (e.target.checked) updateLabelOcclusion(true);
});

editorToggle.addEventListener('change', (e) => {
  setEditorEnabled(e.target.checked);
});

editorUndoBtn.addEventListener('click', () => routeEditor.undo());
editorClearSelBtn.addEventListener('click', () => routeEditor.clearSelection());

editorCopyJsonBtn.addEventListener('click', async () => {
  const jsonText = routeEditor.exportJsonString();
  try {
    await navigator.clipboard.writeText(jsonText);
    showToast('更新後の map_data.json をクリップボードにコピーしました');
  } catch {
    console.log(jsonText);
    showToast('コピーに失敗したためコンソールに出力しました');
  }
});

editorDownloadJsonBtn.addEventListener('click', () => {
  const jsonText = routeEditor.exportJsonString();
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'map_data.json';
  a.click();
  URL.revokeObjectURL(url);
  showToast('map_data.json をダウンロードしました');
});

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.fov =
    state.viewMode === 'eye' ? computeEyeModeFov() : computeOverviewFov();
  camera.updateProjectionMatrix();
  applyResponsiveControlsSensitivity();
  renderer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
});

// 制作クレジットを credits.json から読み込み反映する
async function loadCredits() {
  try {
    const res = await fetch('./credits.json');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();

    if (creditOrganizationEl) {
      creditOrganizationEl.textContent = data.organization || '-';
    }
    if (creditLeaderEl) {
      creditLeaderEl.textContent = data.leader || '-';
    }
    if (creditModelersEl) {
      creditModelersEl.innerHTML = '';
      const members = Array.isArray(data.modelers) ? data.modelers : [];
      for (const name of members) {
        if (!name) continue;
        const span = document.createElement('span');
        span.textContent = name;
        creditModelersEl.appendChild(span);
      }
      if (creditModelersEl.children.length === 0) {
        creditModelersEl.textContent = '-';
      }
    }
  } catch (err) {
    console.warn('credits.json の読み込みに失敗しました:', err);
  }
}

loadCredits();

// 16. 初期化（map_data.json と GLB の読み込み）
async function init() {
  try {
    statusLabel.textContent = 'マップ設定を読み込み中...';
    const res = await fetch('./map_data.json');
    if (!res.ok) {
      throw new Error(`map_data.json の読み込みに失敗 (${res.status})`);
    }
    const mapData = await res.json();
    state.mapData = mapData;

    for (const dest of mapData.destinations) {
      state.destinationsById.set(dest.id, dest);
    }
    state.searcher = createDestinationSearcher(mapData.destinations);

    statusLabel.textContent = '3Dモデルを読み込み中...';
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(mapData.modelFile);
    onModelLoaded(gltf);
  } catch (err) {
    console.error(err);
    statusLabel.textContent = `エラー: ${err.message}`;
  }
}

function onModelLoaded(gltf) {
  const model = gltf.scene;
  scene.add(model);
  model.updateMatrixWorld(true);

  const box = new THREE.Box3().setFromObject(model);
  state.buildingMin.copy(box.min);
  box.getCenter(state.buildingCenter);
  box.getSize(state.buildingSize);
  state.buildingMaxDim =
    Math.max(state.buildingSize.x, state.buildingSize.y, state.buildingSize.z) || 10;

  // 迷子防止ガード：パン移動範囲とズーム距離上限・下限を建物サイズに合わせて設定
  const panPad = 8;
  state.panBounds = {
    minX: box.min.x - panPad,
    maxX: box.max.x + panPad,
    minZ: box.min.z - panPad,
    maxZ: box.max.z + panPad,
  };
  controls.minDistance = 12;
  controls.maxDistance = Math.max(130, state.buildingMaxDim * 1.15);

  const destNodes = [];
  const wpNodes = [];
  const uniqueMaterials = new Set();

  model.traverse((node) => {
    if (node.isMesh && node.material) {
      state.occluderMeshes.push(node);
      const materials = Array.isArray(node.material)
        ? node.material
        : [node.material];
      for (const mat of materials) {
        mat.clipShadows = true;
        mat.side = THREE.DoubleSide;
        uniqueMaterials.add(mat);
      }
    }

    if (node.name.startsWith('dest_')) {
      destNodes.push(node);
      const pos = new THREE.Vector3();
      node.getWorldPosition(pos);
      state.nodePositions.set(node.name, pos);
    } else if (node.name.startsWith('wp_')) {
      wpNodes.push(node);
      const pos = new THREE.Vector3();
      node.getWorldPosition(pos);
      state.nodePositions.set(node.name, pos);
    } else if (node.name.startsWith('room_')) {
      const roomBox = new THREE.Box3().setFromObject(node);
      state.roomCenters.set(node.name, roomBox.getCenter(new THREE.Vector3()));
      const meshSet = new Set();
      node.traverse((child) => {
        if (child.isMesh) meshSet.add(child);
      });
      state.roomMeshesById.set(node.name, meshSet);
    }
  });

  state.modelMaterials = Array.from(uniqueMaterials);

  const wpYs = [...destNodes, ...wpNodes]
    .map((n) => state.nodePositions.get(n.name)?.y)
    .filter((y) => typeof y === 'number');

  state.avgWaypointY =
    wpYs.length > 0
      ? wpYs.reduce((sum, y) => sum + y, 0) / wpYs.length
      : box.min.y + 0.1;
  state.estimatedFloorY = state.avgWaypointY - 0.1;

  resetCameraView();

  const minY = box.min.y;
  const maxY = box.max.y;
  const margin = Math.max(0.2, state.buildingSize.y * 0.05);
  const configuredClipHeight = state.mapData.floor?.defaultClipHeight;
  const targetClipHeight =
    typeof configuredClipHeight === 'number'
      ? configuredClipHeight
      : state.estimatedFloorY + (state.mapData.floor?.defaultClipOffset ?? 2.9);

  state.defaultClipHeight = Math.min(
    maxY + margin,
    Math.max(minY, targetClipHeight)
  );

  clipSlider.min = (minY - margin).toFixed(2);
  clipSlider.max = (maxY + margin).toFixed(2);
  clipSlider.step = Math.max(0.01, state.buildingSize.y / 300).toFixed(3);
  applyClippingEnabled(true);
  setClipHeight(state.defaultClipHeight);

  state.graph = buildGraph(state.mapData.edges, state.nodePositions);
  createDestinationLabels(state.mapData.destinations);
  rebuildDebugVisuals();
  updateLabelOcclusion(true);

  fromInput.disabled = false;
  toInput.disabled = false;
  swapBtn.disabled = false;

  // URLクエリ (?from=...&to=...) があれば最初からルート案内モードで開く
  const params = new URLSearchParams(window.location.search);
  const queryFrom = resolveDestinationId(
    state.mapData.destinations,
    params.get('from')
  );
  const queryTo = resolveDestinationId(
    state.mapData.destinations,
    params.get('to')
  );

  if (queryFrom || queryTo) {
    state.fromId = queryFrom || '';
    state.toId = queryTo || '';
    setCardMode('route');
    syncRouteInputTexts();
    updateRoute();
  } else {
    setCardMode('search');
  }

  statusLabel.textContent = `読込完了（目的地 ${destNodes.length}件 / 経路点 ${wpNodes.length}件）`;
}

// 17. アニメーションループ
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const delta = clock.getDelta();
  const elapsed = clock.getElapsedTime();

  const pulseScale = 1 + 0.28 * Math.sin(elapsed * 4.0);
  const pulseOpacity = 0.25 + 0.35 * (0.5 + 0.5 * Math.cos(elapsed * 4.0));
  for (const beacon of [state.startBeacon, state.goalBeacon]) {
    if (!beacon) continue;
    const pulseRing = beacon.getObjectByName('pulseRing');
    if (pulseRing) {
      pulseRing.scale.set(pulseScale, pulseScale, 1);
      pulseRing.material.opacity = pulseOpacity;
    }
  }

  if (state.viewMode === 'eye') {
    railCamera.update(delta);
  } else {
    if (state.cameraTransition) {
      const tr = state.cameraTransition;
      tr.elapsed += Math.min(delta, 0.05);
      const t = Math.min(1, tr.elapsed / tr.duration);
      const ease = 1 - Math.pow(1 - t, 3);
      if (tr.type === 'spherical') {
        const radius = THREE.MathUtils.lerp(tr.startRadius, tr.endRadius, ease);
        const phi = THREE.MathUtils.lerp(tr.startPhi, tr.endPhi, ease);
        const theta = THREE.MathUtils.lerp(tr.startTheta, tr.endTheta, ease);
        _tempSpherical.set(radius, phi, theta);
        _tempOffset.setFromSpherical(_tempSpherical);
        controls.target.copy(tr.target);
        camera.position.copy(tr.target).add(_tempOffset);
      } else {
        camera.position.lerpVectors(tr.startPos, tr.endPos, ease);
        controls.target.lerpVectors(tr.startTarget, tr.endTarget, ease);
      }
      if (t >= 1) {
        state.cameraTransition = null;
      }
    }
    controls.update();
    if (!state.cameraTransition) {
      clampOverviewTarget();
    }
    syncTiltButtonLabel();
  }

  occlusionElapsed += delta;
  if (occlusionElapsed >= 0.08) {
    occlusionElapsed = 0;
    updateLabelOcclusion(false);
  }

  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
}

init();
animate();
