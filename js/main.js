import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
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

// DOM要素（ナビ・設定）
const container = document.getElementById('canvas-container');
const fromSelect = document.getElementById('from-select');
const toSelect = document.getElementById('to-select');
const swapBtn = document.getElementById('swap-btn');
const resetViewBtn = document.getElementById('reset-view-btn');
const copyLinkBtn = document.getElementById('copy-link-btn');
const themeModeToggleBtn = document.getElementById('theme-mode-toggle-btn');
const routeSummary = document.getElementById('route-summary');
const routeDistanceEl = document.getElementById('route-distance');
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
const railStepBadgeEl = document.getElementById('rail-step-badge');
const railInstructionEl = document.getElementById('rail-instruction');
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
  defaultClipHeight: 4.6,
  arrowTexture: null,
  startBeacon: null,
  goalBeacon: null,
  currentPathIds: [],
  viewMode: 'overview', // 'overview' | 'eye'
  savedOverview: null,
  savedPreEditorCamera: null,
  themeId: DEFAULT_THEME_ID,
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
scene.background = new THREE.Color(0x161a23);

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

// 3D空間上の日本語ラベル用 CSS2DRenderer
const labelRenderer = new CSS2DRenderer();
labelRenderer.setSize(window.innerWidth, window.innerHeight);
labelRenderer.domElement.id = 'label-layer';
container.appendChild(labelRenderer.domElement);

// 2. OrbitControls
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.enableRotate = true;
controls.enableZoom = true;
controls.enablePan = true;
controls.screenSpacePanning = false;
controls.maxPolarAngle = Math.PI * 0.49;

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

// 5. クリッピング平面（下向き法線 (0, -1, 0) で高さ constant より上を非表示）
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
    railStepBadgeEl.textContent =
      info.stopCount > 0 ? `${info.stopIndex + 1} / ${info.stopCount}` : '--';
    railInstructionEl.textContent = info.instruction || info.stopLabel || '';
    railRemainingEl.textContent =
      info.u >= 0.995 ? '到着' : `残り約 ${Math.ceil(info.remainingMeters)} m`;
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

// 7. 開発用経路接続エディタ初期化（Blender配置済みのノード間を真上視点で接続・解除）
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
 * ※ 初期カメラ位置を微調整したい場合はここの数値を変更してください
 */
function getOverviewFraming() {
  const {
    buildingMin: min,
    buildingCenter: center,
    buildingSize: size,
    estimatedFloorY,
  } = state;

  // 左右中心（正面玄関〜受付・待合椅子エリアが中央に収まるよう少し+Z側へオフセット）
  const focusZ = center.z + size.z * 0.045;

  // カメラの注視点（1Fロビー中央の床面高さ）
  const target = new THREE.Vector3(
    min.x + size.x * 0.135,
    estimatedFloorY,
    focusZ
  );

  // カメラの位置（正面玄関の少し手前・上方から見下ろす構図）
  const position = new THREE.Vector3(
    min.x - size.x * 0.05,
    estimatedFloorY + size.x * 0.155,
    focusZ
  );

  return { position, target };
}

/**
 * カメラを真上からの2D平面見下ろし視点に固定する（経路接続作業用）
 */
function enterTopDownCamera() {
  const { buildingMin: min, buildingCenter: center, buildingSize: size, estimatedFloorY } = state;
  state.savedPreEditorCamera = {
    position: camera.position.clone(),
    target: controls.target.clone(),
    clipEnabled: clipToggle.checked,
    debugVisible: debugGroup.visible,
  };

  // 正面玄関を下・館内奥を上にしたまま真上から見下ろす（-Xに極小オフセットで向きを一致させる）
  const focusX = min.x + size.x * 0.28;
  controls.target.set(focusX, estimatedFloorY, center.z);
  camera.position.set(focusX - 0.05, estimatedFloorY + Math.max(size.x * 0.65, size.z * 1.15), center.z);
  camera.updateProjectionMatrix();

  // 回転を禁止し、ドラッグで2Dパン・ホイールでズームできる真上専用操作にする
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

/**
 * 真上専用視点から通常の3D俯瞰視点へ戻す
 */
function exitTopDownCamera() {
  controls.enableRotate = true;
  controls.screenSpacePanning = false;
  controls.mouseButtons = {
    LEFT: THREE.MOUSE.ROTATE,
    MIDDLE: THREE.MOUSE.DOLLY,
    RIGHT: THREE.MOUSE.PAN,
  };
  controls.touches = {
    ONE: THREE.TOUCH.ROTATE,
    TWO: THREE.TOUCH.DOLLY_PAN,
  };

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

  if (mode === 'eye') {
    if (!railCamera.hasRoute()) {
      showToast('出発地と目的地を選択すると、目線カメラでルート案内できます');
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
    };

    state.viewMode = 'eye';
    controls.enabled = false;

    // 目線カメラモード中はクリッピング平面を解除し、VR本来の壁・天井を表示
    applyClippingEnabled(false);
    clipToggle.disabled = true;
    clipResetBtn.disabled = true;

    camera.fov = 60;
    camera.near = 0.1;
    camera.updateProjectionMatrix();

    railCamera.enter();

    modeOverviewBtn.classList.remove('is-active');
    modeOverviewBtn.setAttribute('aria-pressed', 'false');
    modeEyeBtn.classList.add('is-active');
    modeEyeBtn.setAttribute('aria-pressed', 'true');
    railControlsEl.hidden = false;
    resetViewBtn.hidden = true;
    renderer.domElement.style.cursor = 'grab';
    updateLabelOcclusion(true);
    return;
  }

  railCamera.exit();
  state.viewMode = 'overview';
  renderer.domElement.style.cursor = '';

  camera.fov = 45;
  camera.updateProjectionMatrix();

  controls.enabled = true;
  clipToggle.disabled = false;
  clipResetBtn.disabled = false;

  const restoreClip = state.savedOverview ? state.savedOverview.clipEnabled : true;
  applyClippingEnabled(restoreClip);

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
  updateLabelOcclusion(true);
}

function setEditorEnabled(enabled) {
  if (enabled && state.viewMode === 'eye') {
    setViewMode('overview');
  }

  editorControlsEl.hidden = !enabled;
  document.body.classList.toggle('is-editor-mode', enabled);

  if (enabled) {
    // 経路接続しやすいよう真上視点に固定し、クリッピングON＆デバッグ点・線を全表示
    enterTopDownCamera();
    applyClippingEnabled(true);
    debugToggle.checked = true;
    debugGroup.visible = true;
    rebuildDebugVisuals();
  } else {
    exitTopDownCamera();
  }

  routeEditor.setEnabled(enabled);
}

function getActiveTheme() {
  return THEMES[state.themeId] || THEMES[DEFAULT_THEME_ID];
}

/**
 * 案Cのライト／ダークモードを適用する（CSS・3D背景・床面矢印・ビーコン色を一括切替）
 */
function applyTheme(themeId, { silent = false } = {}) {
  const theme = THEMES[themeId] || THEMES[DEFAULT_THEME_ID];
  state.themeId = theme.id;

  document.documentElement.dataset.theme = theme.id;
  scene.background = new THREE.Color(theme.sceneBg);

  if (themeModeToggleBtn) {
    const isDark = theme.id === 'dark';
    themeModeToggleBtn.textContent = isDark ? 'ライト' : 'ダーク';
    themeModeToggleBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
    themeModeToggleBtn.title = isDark ? 'ライトモードに切替' : 'ダークモードに切替';
  }

  try {
    localStorage.setItem('hospital_nav_color_mode', theme.id);
  } catch {
    // プライベートブラウズ等で保存不可の場合は無視
  }

  // ルート描画済みなら、目線カメラの現在位置を保ったまま床面矢印・ビーコンの色だけ再描画
  if (state.graph && fromSelect.value && toSelect.value) {
    renderRouteVisualsOnly(fromSelect.value, toSelect.value);
  }

  if (!silent) {
    showToast(`${theme.name}に切り替えました`, 1500);
  }
}

// 9. 床面矢印用の高精細テクスチャ生成（上方向 = 進行方向を向く矢印）
function createFloorArrowTexture(theme) {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 256, 256);

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(128, 22);   // 矢じり先端
  ctx.lineTo(222, 124);  // 右翼
  ctx.lineTo(168, 124);  // 右くびれ
  ctx.lineTo(168, 226);  // 軸右下
  ctx.lineTo(88, 226);   // 軸左下
  ctx.lineTo(88, 124);   // 左くびれ
  ctx.lineTo(34, 124);   // 左翼
  ctx.closePath();

  ctx.shadowColor = theme.arrowShadow;
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;

  ctx.fillStyle = theme.arrowFill;
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.lineWidth = 14;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = theme.arrowStroke;
  ctx.stroke();

  ctx.fillStyle = theme.arrowInner;
  ctx.fill();
  ctx.restore();

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

/**
 * 廊下の曲がり角で壁にめり込まないよう、角だけ小さく丸めた CurvePath を構築する
 */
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
 * 曲線に沿って床に平たく敷くガイド帯メッシュを生成する
 */
function createFloorRibbonMesh(curvePath, width, yOffset) {
  const totalLen = Math.max(curvePath.getLength(), 0.1);
  const divisions = Math.max(24, Math.ceil(totalLen * 4));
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

  const theme = getActiveTheme();
  const mat = new THREE.MeshBasicMaterial({
    color: theme.ribbonColor,
    transparent: true,
    opacity: theme.ribbonOpacity,
    side: THREE.DoubleSide,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  return new THREE.Mesh(geo, mat);
}

/**
 * 曲線に沿って床面に進行方向の矢印を等間隔に並べて描画する
 */
function addFloorArrowsAlongCurve(curvePath, arrowY) {
  const totalLen = curvePath.getLength();
  if (totalLen < 0.3) return;

  const theme = getActiveTheme();

  // 矢印の下に薄いガイド帯を敷いて俯瞰でも経路をわかりやすくする
  routeGroup.add(createFloorRibbonMesh(curvePath, 0.24, arrowY - 0.015));

  const arrowTexture = createFloorArrowTexture(theme);
  state.arrowTexture = arrowTexture;

  const arrowSize = theme.arrowSize;
  const arrowGeo = new THREE.PlaneGeometry(arrowSize, arrowSize);
  // PlaneGeometry の +Y（矢印の先端）を -Z 方向に向けて床に寝かせる
  arrowGeo.rotateX(-Math.PI / 2);

  const arrowMat = new THREE.MeshBasicMaterial({
    map: arrowTexture,
    transparent: true,
    opacity: 0.96,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });

  // 出発・到着ビーコンと重ならないよう両端を少し空けて等間隔配置
  const spacing = 1.25;
  const margin = Math.min(0.65, totalLen * 0.18);
  const usableLen = Math.max(0, totalLen - margin * 2);
  const count = Math.max(1, Math.floor(usableLen / spacing) + 1);

  for (let i = 0; i < count; i++) {
    const dist =
      count === 1 ? totalLen * 0.5 : margin + (usableLen * i) / (count - 1);
    const u = THREE.MathUtils.clamp(dist / totalLen, 0.001, 0.999);
    const pt = curvePath.getPointAt(u);
    const tangent = curvePath.getTangentAt(u);
    tangent.y = 0;
    if (tangent.lengthSq() < 1e-6) continue;
    tangent.normalize();

    const arrowMesh = new THREE.Mesh(arrowGeo, arrowMat);
    arrowMesh.position.set(pt.x, arrowY, pt.z);
    // 初期の矢印先端は -Z 向きなので、atan2(-tangent.x, -tangent.z) で進行方向に向ける
    arrowMesh.rotation.y = Math.atan2(-tangent.x, -tangent.z);
    routeGroup.add(arrowMesh);
  }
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

function updateLabelHighlights(fromId, toId) {
  for (const [id, labelObj] of state.labelObjects.entries()) {
    const el = labelObj.element;
    el.classList.remove('is-start', 'is-goal');
    const badge = el.querySelector('.label-badge');
    if (id === fromId && id === toId) {
      el.classList.add('is-goal');
      badge.textContent = '現在地';
      badge.hidden = false;
    } else if (id === fromId) {
      el.classList.add('is-start');
      badge.textContent = '出発';
      badge.hidden = false;
    } else if (id === toId) {
      el.classList.add('is-goal');
      badge.textContent = '目的地';
      badge.hidden = false;
    } else {
      badge.textContent = '';
      badge.hidden = true;
    }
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

/**
 * 現在のルート配列から床面の矢印と出発・到着ビーコンのみを描画する（テーマ切替時にも利用）
 */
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
  addFloorArrowsAlongCurve(curvePath, floorArrowY);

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

/**
 * 出発地・目的地から最短経路を計算し、床面の矢印ルート＆目線カメラ用レールを更新する
 */
function updateRoute() {
  clearRouteVisuals();

  const fromId = fromSelect.value;
  const toId = toSelect.value;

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

  // 目的物（room_* の中心座標）を取得し、目線カメラ到着時にその方向を向くように渡す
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
  const { buildingMaxDim: maxDim } = state;
  const { position, target } = getOverviewFraming();
  controls.target.copy(target);
  camera.position.copy(position);
  camera.near = Math.max(0.1, maxDim / 1000);
  camera.far = maxDim * 15;
  camera.updateProjectionMatrix();
  controls.update();
}

function createDestinationLabels(destinations) {
  for (const dest of destinations) {
    const destPos = state.nodePositions.get(dest.id);
    if (!destPos) continue;

    const roomCenter = dest.roomId ? state.roomCenters.get(dest.roomId) : null;
    const labelPos = roomCenter
      ? new THREE.Vector3(roomCenter.x, destPos.y + 1.25, roomCenter.z)
      : new THREE.Vector3(destPos.x, destPos.y + 1.25, destPos.z);

    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'map-label';
    el.dataset.destId = dest.id;
    el.innerHTML = `
      <span class="label-badge" hidden></span>
      <span class="label-text"></span>
    `;
    el.querySelector('.label-text').textContent = dest.name;

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      if (routeEditor.enabled) return;
      if (fromSelect.value === dest.id) return;
      toSelect.value = dest.id;
      if (!fromSelect.value && destinations.length > 1) {
        const fallbackFrom = destinations.find((d) => d.id !== dest.id);
        if (fallbackFrom) fromSelect.value = fallbackFrom.id;
      }
      updateRoute();
    });

    const labelObj = new CSS2DObject(el);
    labelObj.position.copy(labelPos);
    labelGroup.add(labelObj);
    state.labelObjects.set(dest.id, labelObj);

    // 視認判定（遮蔽カリング）用のプローブ座標と自オブジェクト除外セットを登録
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

// 日本語ラベルの遮蔽（オクルージョン）判定用ワークオブジェクト
const occlusionRaycaster = new THREE.Raycaster();
const occlusionFrustum = new THREE.Frustum();
const occlusionProjScreenMatrix = new THREE.Matrix4();
const occlusionDir = new THREE.Vector3();
const lastOcclusionCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
const lastOcclusionCamQuat = new THREE.Quaternion();
let lastOcclusionClipKey = '';
let occlusionElapsed = 0;

/**
 * カメラから見えていない（画角外・壁や天井に遮蔽されている）日本語ラベルを非表示にする
 * @param {boolean} force - 状態変化直後に間引きを無視して即時更新するか
 */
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

    // 1. カメラ画角外ならレイキャストせず即非表示
    if (!occlusionFrustum.containsPoint(meta.labelObj.position)) {
      el.classList.add('is-occluded');
      continue;
    }

    // 2. カメラからプローブ点へレイを飛ばし、壁・天井に遮蔽されていないか判定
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
        // 目的地自身の room_* メッシュによる自己遮蔽は無視
        if (meta.ownMeshes.has(hit.object)) continue;

        // クリッピング有効時はスライスされて非表示になっている天井・上部壁のヒットを無視
        if (clipEnabled && hit.point.y > clipPlane.constant + 0.02) continue;

        // ガラスなどほぼ透明なマテリアルは遮蔽とみなさない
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

/**
 * デバッグ用・経路接続エディタ用のノード球体（dest_*赤・wp_*緑）と全グラフ線を再構築する
 */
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

  // 全グラフエッジ線
  const edges = state.mapData?.edges || [];
  const linePositions = [];
  for (const [a, b] of edges) {
    const posA = state.nodePositions.get(a);
    const posB = state.nodePositions.get(b);
    if (!posA || !posB) continue;
    linePositions.push(posA.x, posA.y + 0.08, posA.z);
    linePositions.push(posB.x, posB.y + 0.08, posB.z);
  }

  if (linePositions.length > 0) {
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(linePositions, 3)
    );
    const lineMat = new THREE.LineBasicMaterial({
      color: 0x4ade80,
      transparent: true,
      opacity: 0.85,
    });
    debugGroup.add(new THREE.LineSegments(lineGeo, lineMat));
  }

  routeEditor.setNodeMarkerMeshes(markerMeshes);
}

function populateSelects(destinations) {
  const placeholderFrom = '<option value="">出発地を選択...</option>';
  const placeholderTo = '<option value="">目的地を選択...</option>';

  const optionsHtml = destinations
    .map(
      (d) => `<option value="${d.id}">${d.name}（${d.category}）</option>`
    )
    .join('');

  fromSelect.innerHTML = placeholderFrom + optionsHtml;
  toSelect.innerHTML = placeholderTo + optionsHtml;
  fromSelect.disabled = false;
  toSelect.disabled = false;
  swapBtn.disabled = false;
}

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
    populateSelects(mapData.destinations);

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

  // 床面高さ算出後に、正面玄関の少し上から見下ろす初期視点へカメラをセット
  resetCameraView();

  const clipOffset = state.mapData.floor?.defaultClipOffset ?? 1.5;
  const minY = box.min.y;
  const maxY = box.max.y;
  const margin = Math.max(0.2, state.buildingSize.y * 0.05);

  state.defaultClipHeight = Math.min(
    maxY + margin,
    Math.max(minY, state.estimatedFloorY + clipOffset)
  );

  clipSlider.min = (minY - margin).toFixed(2);
  clipSlider.max = (maxY + margin).toFixed(2);
  clipSlider.step = Math.max(0.01, state.buildingSize.y / 300).toFixed(3);
  applyClippingEnabled(true);
  setClipHeight(state.defaultClipHeight);

  // グラフ構築・ラベル・デバッグマーカー生成
  state.graph = buildGraph(state.mapData.edges, state.nodePositions);
  createDestinationLabels(state.mapData.destinations);
  rebuildDebugVisuals();
  updateLabelOcclusion(true);

  // URLクエリパラメータ (?from=...&to=...) の自動反映
  const params = new URLSearchParams(window.location.search);
  const queryFrom = resolveDestinationId(
    state.mapData.destinations,
    params.get('from')
  );
  const queryTo = resolveDestinationId(
    state.mapData.destinations,
    params.get('to')
  );

  if (queryFrom) fromSelect.value = queryFrom;
  if (queryTo) toSelect.value = queryTo;
  if (queryFrom || queryTo) {
    updateRoute();
  }

  statusLabel.textContent = `読込完了（目的地 ${destNodes.length}件 / 経路点 ${wpNodes.length}件）`;
}

// --- UIイベント ---
fromSelect.addEventListener('change', updateRoute);
toSelect.addEventListener('change', updateRoute);

swapBtn.addEventListener('click', () => {
  const tmp = fromSelect.value;
  fromSelect.value = toSelect.value;
  toSelect.value = tmp;
  updateRoute();
});

resetViewBtn.addEventListener('click', () => {
  if (routeEditor.enabled) {
    // 経路接続モード中は真上の初期位置に戻す
    const { buildingMin: min, buildingCenter: center, buildingSize: size, estimatedFloorY } = state;
    const focusX = min.x + size.x * 0.28;
    controls.target.set(focusX, estimatedFloorY, center.z);
    camera.position.set(focusX - 0.05, estimatedFloorY + Math.max(size.x * 0.65, size.z * 1.15), center.z);
    controls.update();
  } else {
    resetCameraView();
  }
});

copyLinkBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(window.location.href);
    showToast('現在のルートURLをコピーしました');
  } catch {
    prompt('以下のURLをコピーしてください:', window.location.href);
  }
});

// 視点モード切替ボタン
modeOverviewBtn.addEventListener('click', () => setViewMode('overview'));
modeEyeBtn.addEventListener('click', () => setViewMode('eye'));

// 目線カメラ操作ボタン
railPlayBtn.addEventListener('click', () => railCamera.togglePlay());
railNextBtn.addEventListener('click', () => railCamera.stepNext());
railPrevBtn.addEventListener('click', () => railCamera.stepPrev());
railCenterLookBtn.addEventListener('click', () => railCamera.resetLook());
railProgressEl.addEventListener('input', (e) => {
  const val = parseFloat(e.target.value) / 1000;
  railCamera.seekTo(val);
});

// 目線カメラモード中のスクロール（トラックパッド2本指 / マウスホイール）で周囲を見渡す
renderer.domElement.addEventListener(
  'wheel',
  (e) => {
    if (state.viewMode !== 'eye') return;
    e.preventDefault();
    const dx = e.deltaMode === 1 ? e.deltaX * 18 : e.deltaX;
    const dy = e.deltaMode === 1 ? e.deltaY * 18 : e.deltaY;
    const clampedX = THREE.MathUtils.clamp(dx, -180, 180);
    const clampedY = THREE.MathUtils.clamp(dy, -180, 180);
    // 横スクロールで左右見渡し、縦スクロールで上下見渡し
    railCamera.adjustLook(-clampedX * 0.0042, -clampedY * 0.0032);
  },
  { passive: false }
);

// 目線カメラモード中のドラッグ（マウス左ドラッグ / タッチ1本指スワイプ）で周囲を見渡す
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
  // パノラマ操作感（右ドラッグで左を見る・下ドラッグで上を見る）
  railCamera.adjustLook(dx * 0.0045, dy * 0.0035);
});

window.addEventListener('pointerup', () => {
  if (!eyeLookDragActive) return;
  eyeLookDragActive = false;
  if (state.viewMode === 'eye') {
    renderer.domElement.style.cursor = 'grab';
  }
});

// 目線カメラモード中のキーボード視点操作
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

// ライト／ダークモード切替ボタン
themeModeToggleBtn.addEventListener('click', () => {
  applyTheme(state.themeId === 'dark' ? 'light' : 'dark');
});

// 保存済みカラーモードがあれば初期適用（デフォルトは案Cライトモード）
try {
  const savedMode = localStorage.getItem('hospital_nav_color_mode');
  applyTheme(savedMode && THEMES[savedMode] ? savedMode : DEFAULT_THEME_ID, {
    silent: true,
  });
} catch {
  applyTheme(DEFAULT_THEME_ID, { silent: true });
}

// クリッピング・表示設定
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

// 経路接続エディタUI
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
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  labelRenderer.setSize(window.innerWidth, window.innerHeight);
});

// アニメーションループ
const clock = new THREE.Clock();

function animate() {
  requestAnimationFrame(animate);
  const delta = clock.getDelta();
  const elapsed = clock.getElapsedTime();

  // 出発・到着ビーコンの脈動アニメーション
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
    controls.update();
  }

  // 日本語ラベルの視認・遮蔽チェック（約12Hzで軽量更新）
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
