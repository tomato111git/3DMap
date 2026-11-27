import * as THREE from 'three';

/**
 * 一人称目線カメラ（レール移動＋周囲を見渡す首振り視点）コントローラー
 * 最短ルート上に滑らかなレールを構築し、自動進行・曲がり角ごとのコマ送り・ドラッグ/スクロールでの周囲見渡しを提供する
 */
export class RailCameraController {
  /**
   * @param {THREE.PerspectiveCamera} camera
   * @param {{ onStateChange?: (info: object) => void }} callbacks
   */
  constructor(camera, callbacks = {}) {
    this.camera = camera;
    this.onStateChange = callbacks.onStateChange || (() => {});

    this.active = false;
    this.isPlaying = false;
    this.curvePath = null;
    this.totalLength = 0;

    // 目的地オブジェクト（room_* 等）の注視点
    this.goalLookTarget = null;
    this.eyeHeightY = 4.65;

    // 現在位置（0.0〜1.0 の等弧長パラメータ u）
    this.u = 0;
    // コマ送り時の目標 u（null ならコマ送り移動中ではない）
    this.targetU = null;

    // 速度設定（m/秒：自動再生・コマ送りともに程よく滑らかなペース）
    this.walkSpeed = 1.85;
    this.stepSpeed = 3.2;
    this.lookAheadDistance = 3.0;
    // 目的地の少し手前で停止するためのマージン（m）
    this.stopBeforeGoalMeters = 1.6;

    // 曲がり角・停留ステップ一覧: [{ u, nodeId, label, instruction }]
    this.stops = [];
    this.currentStopIndex = 0;

    // レール基準の進行方向ベクトル（滑らか補間用）
    this.currentLookDir = new THREE.Vector3(0, 0, -1);
    this.initializedLookDir = false;

    // ユーザーによる首振りオフセット（ラジアン）
    this.lookYawOffset = 0;
    this.lookPitchOffset = 0;
    this.targetYawOffset = 0;
    this.targetPitchOffset = 0;
    this.maxPitchOffset = THREE.MathUtils.degToRad(36);
    this._lastLookingAway = false;
  }

  /**
   * ルート情報から目線高さのレールと曲がり角ステップを構築する
   */
  setRoute({ pathIds, nodePositions, destinationsById, goalObjectPos = null, eyeHeightY }) {
    this.stopPlayback();
    this.u = 0;
    this.targetU = null;
    this.stops = [];
    this.currentStopIndex = 0;
    this.initializedLookDir = false;
    this._resetLookImmediate();
    this.eyeHeightY = eyeHeightY ?? 4.65;

    if (!pathIds || pathIds.length < 2) {
      this.curvePath = null;
      this.totalLength = 0;
      this.goalLookTarget = null;
      this._emitState();
      return;
    }

    const rawEyePoints = pathIds.map((id) => {
      const p = nodePositions.get(id);
      return new THREE.Vector3(p.x, this.eyeHeightY, p.z);
    });

    // 目的地の注視点を決定（room_* の中心を優先し、カメラから大きく見下ろさない高さに収める）
    const destNodePos = nodePositions.get(pathIds[pathIds.length - 1]);
    if (goalObjectPos) {
      const clampedY = THREE.MathUtils.clamp(
        goalObjectPos.y,
        this.eyeHeightY - 0.45,
        this.eyeHeightY + 0.15
      );
      this.goalLookTarget = new THREE.Vector3(goalObjectPos.x, clampedY, goalObjectPos.z);
    } else if (destNodePos) {
      this.goalLookTarget = new THREE.Vector3(
        destNodePos.x,
        this.eyeHeightY - 0.15,
        destNodePos.z
      );
    } else {
      this.goalLookTarget = null;
    }

    // 終点を「目的地の少し手前」に引き戻したポイント列を作る
    const eyePoints = rawEyePoints.map((p) => p.clone());
    const lastIdx = eyePoints.length - 1;
    const prevPt = eyePoints[lastIdx - 1];
    const endPt = eyePoints[lastIdx];
    const lastSegVec = new THREE.Vector3().subVectors(endPt, prevPt);
    const lastSegLen = lastSegVec.length();

    if (lastSegLen > 0.4) {
      const pullBack = Math.min(this.stopBeforeGoalMeters, lastSegLen * 0.45);
      endPt.addScaledVector(lastSegVec.normalize(), -pullBack);
    }

    const { curvePath, nodeUList } = this._buildRailCurve(eyePoints, 0.55);
    this.curvePath = curvePath;
    this.totalLength = Math.max(curvePath.getLength(), 0.01);

    // スタート・曲がり角・ゴールをコマ送りステップとして抽出
    const getDisplayName = (id) => destinationsById.get(id)?.name || id;
    this.routeTitle = `${getDisplayName(pathIds[0])} → ${getDisplayName(pathIds[pathIds.length - 1])}`;
    const goalName = getDisplayName(pathIds[pathIds.length - 1]);

    for (let i = 0; i < pathIds.length; i++) {
      const isStart = i === 0;
      const isEnd = i === pathIds.length - 1;

      if (isStart) {
        this.stops.push({
          u: 0,
          nodeId: pathIds[i],
          label: `${getDisplayName(pathIds[i])}（出発）`,
          instruction: `${goalName}へ向かってまっすぐ進みます`,
        });
        continue;
      }

      if (isEnd) {
        this.stops.push({
          u: 1,
          nodeId: pathIds[i],
          label: `${getDisplayName(pathIds[i])}（到着）`,
          instruction: `目的地「${goalName}」に到着しました`,
        });
        continue;
      }

      const prev = eyePoints[i - 1];
      const curr = eyePoints[i];
      const next = eyePoints[i + 1];

      const vIn = new THREE.Vector3(curr.x - prev.x, 0, curr.z - prev.z);
      const vOut = new THREE.Vector3(next.x - curr.x, 0, next.z - curr.z);
      if (vIn.lengthSq() < 1e-4 || vOut.lengthSq() < 1e-4) continue;

      vIn.normalize();
      vOut.normalize();
      const dot = THREE.MathUtils.clamp(vIn.dot(vOut), -1, 1);
      const angleDeg = THREE.MathUtils.radToDeg(Math.acos(dot));

      if (angleDeg >= 18) {
        const crossY = vIn.z * vOut.x - vIn.x * vOut.z;
        const turnDir = crossY > 0 ? '左' : '右';
        const turnText =
          angleDeg >= 135 ? 'ここで折り返します' : `この角を${turnDir}に曲がります`;

        this.stops.push({
          u: nodeUList[i],
          nodeId: pathIds[i],
          label: `曲がり角（${turnDir}折）`,
          instruction: turnText,
        });
      }
    }

    if (this.active) {
      this._snapCameraTo(0);
    }
    this._emitState();
  }

  hasRoute() {
    return Boolean(this.curvePath && this.totalLength > 0.05);
  }

  enter() {
    if (!this.hasRoute()) return false;
    this.active = true;
    this.isPlaying = false;
    this.targetU = null;
    this.u = 0;
    this.currentStopIndex = 0;
    this.initializedLookDir = false;
    this._resetLookImmediate();
    this._snapCameraTo(0);
    this._emitState();
    return true;
  }

  exit() {
    this.active = false;
    this.isPlaying = false;
    this.targetU = null;
    this._resetLookImmediate();
    this._emitState();
  }

  togglePlay() {
    if (!this.active || !this.hasRoute()) return;
    if (this.isPlaying) {
      this.isPlaying = false;
      this.targetU = null;
    } else {
      if (this.u >= 0.999) {
        this.u = 0;
        this.currentStopIndex = 0;
        this.initializedLookDir = false;
        this._resetLookImmediate();
        this._snapCameraTo(0);
      }
      this.targetU = null;
      this.isPlaying = true;
    }
    this._emitState();
  }

  stopPlayback() {
    this.isPlaying = false;
    this.targetU = null;
  }

  stepNext() {
    if (!this.active || !this.hasRoute() || this.stops.length === 0) return;
    this.isPlaying = false;

    const nextStop = this.stops.find((s) => s.u > this.u + 0.005);
    this.targetU = nextStop ? nextStop.u : 1;
    this._emitState();
  }

  stepPrev() {
    if (!this.active || !this.hasRoute() || this.stops.length === 0) return;
    this.isPlaying = false;

    let prevStop = this.stops[0];
    for (const s of this.stops) {
      if (s.u < this.u - 0.005) {
        prevStop = s;
      }
    }
    this.targetU = prevStop.u;
    this._emitState();
  }

  seekTo(newU) {
    if (!this.active || !this.hasRoute()) return;
    this.isPlaying = false;
    this.targetU = null;
    this.u = THREE.MathUtils.clamp(newU, 0, 1);
    this._updateStopIndex();
    this._snapCameraTo(this.u);
    this._emitState();
  }

  /**
   * ドラッグ／スワイプ／スクロールで現在地から周囲を見渡す（首振り）
   * @param {number} deltaYawRad - 正で左を向く、負で右を向く
   * @param {number} deltaPitchRad - 正で上を向く、負で下を向く
   */
  adjustLook(deltaYawRad, deltaPitchRad) {
    if (!this.active || !this.hasRoute()) return;
    if (Number.isFinite(deltaYawRad)) {
      this.targetYawOffset += deltaYawRad;
      // -π〜+π に正規化して、正面復帰時に最短回転で戻れるようにする
      while (this.targetYawOffset > Math.PI) this.targetYawOffset -= Math.PI * 2;
      while (this.targetYawOffset < -Math.PI) this.targetYawOffset += Math.PI * 2;
    }
    if (Number.isFinite(deltaPitchRad)) {
      this.targetPitchOffset = THREE.MathUtils.clamp(
        this.targetPitchOffset + deltaPitchRad,
        -this.maxPitchOffset,
        this.maxPitchOffset
      );
    }
    this._emitLookAwayIfChanged();
  }

  /**
   * 首振りを滑らかに進行方向（正面）へ戻す
   */
  resetLook() {
    if (!this.active) return;
    this.targetYawOffset = 0;
    this.targetPitchOffset = 0;
    this._emitLookAwayIfChanged();
  }

  _resetLookImmediate() {
    this.lookYawOffset = 0;
    this.lookPitchOffset = 0;
    this.targetYawOffset = 0;
    this.targetPitchOffset = 0;
    this._lastLookingAway = false;
  }

  _isLookingAway() {
    return (
      Math.abs(this.targetYawOffset) > 0.06 ||
      Math.abs(this.targetPitchOffset) > 0.06
    );
  }

  _emitLookAwayIfChanged() {
    const now = this._isLookingAway();
    if (now !== this._lastLookingAway) {
      this._lastLookingAway = now;
      this._emitState();
    }
  }

  update(delta) {
    if (!this.active || !this.hasRoute()) return;

    const dt = Math.min(delta, 0.1);
    let moved = false;

    if (this.isPlaying) {
      const du = (this.walkSpeed * dt) / this.totalLength;
      this.u = Math.min(1, this.u + du);
      moved = true;

      if (this.u >= 1) {
        this.isPlaying = false;
      }
    } else if (this.targetU !== null) {
      const diff = this.targetU - this.u;
      const stepDu = (this.stepSpeed * dt) / this.totalLength;
      if (Math.abs(diff) <= stepDu) {
        this.u = this.targetU;
        this.targetU = null;
      } else {
        this.u += Math.sign(diff) * stepDu;
      }
      moved = true;
    }

    // 移動中は首振りをゆっくり自動で進行方向（正面）へ戻し、3D酔いを防ぐ
    if (moved) {
      const decay = Math.exp(-dt * 2.4);
      this.targetYawOffset *= decay;
      this.targetPitchOffset *= decay;
      if (Math.abs(this.targetYawOffset) < 0.002) this.targetYawOffset = 0;
      if (Math.abs(this.targetPitchOffset) < 0.002) this.targetPitchOffset = 0;
    }

    this._updateCameraPose(dt);

    if (moved) {
      this._updateStopIndex();
      this._lastLookingAway = this._isLookingAway();
      this._emitState();
    } else {
      this._emitLookAwayIfChanged();
    }
  }

  _buildRailCurve(points, filletRadius) {
    const curvePath = new THREE.CurvePath();
    const nodeAnchorLengths = [0];

    if (points.length === 2) {
      curvePath.add(new THREE.LineCurve3(points[0], points[1]));
      nodeAnchorLengths.push(points[0].distanceTo(points[1]));
    } else {
      let currentStart = points[0].clone();
      let accumLength = 0;

      for (let i = 1; i < points.length - 1; i++) {
        const prev = points[i - 1];
        const corner = points[i];
        const next = points[i + 1];

        const vIn = new THREE.Vector3().subVectors(corner, prev);
        const vOut = new THREE.Vector3().subVectors(next, corner);
        const lenIn = vIn.length();
        const lenOut = vOut.length();

        if (lenIn < 0.01 || lenOut < 0.01) {
          nodeAnchorLengths.push(accumLength);
          continue;
        }

        const r = Math.min(filletRadius, lenIn * 0.35, lenOut * 0.35);
        const entryPt = corner.clone().addScaledVector(vIn.normalize(), -r);
        const exitPt = corner.clone().addScaledVector(vOut.normalize(), r);

        if (currentStart.distanceTo(entryPt) > 0.005) {
          const seg = new THREE.LineCurve3(currentStart, entryPt);
          curvePath.add(seg);
          accumLength += seg.getLength();
        }

        const bezier = new THREE.QuadraticBezierCurve3(entryPt, corner, exitPt);
        const bezLen = bezier.getLength();
        curvePath.add(bezier);
        nodeAnchorLengths.push(accumLength + bezLen * 0.45);
        accumLength += bezLen;

        currentStart = exitPt;
      }

      const lastPt = points[points.length - 1];
      if (currentStart.distanceTo(lastPt) > 0.005) {
        const lastSeg = new THREE.LineCurve3(currentStart, lastPt);
        curvePath.add(lastSeg);
        accumLength += lastSeg.getLength();
      }
      nodeAnchorLengths.push(accumLength);
    }

    const totalLen = Math.max(curvePath.getLength(), 0.01);
    const nodeUList = nodeAnchorLengths.map((len) =>
      THREE.MathUtils.clamp(len / totalLen, 0, 1)
    );

    return { curvePath, nodeUList };
  }

  _computeDesiredLookDirection(u, pos) {
    const remainingDist = (1 - u) * this.totalLength;
    const aheadDu = this.lookAheadDistance / this.totalLength;
    const lookU = Math.min(1, u + aheadDu);

    const forwardDir = new THREE.Vector3();
    if (remainingDist > 0.35 && lookU - u > 0.002) {
      const aheadPt = this.curvePath.getPointAt(lookU);
      forwardDir.subVectors(aheadPt, pos);
    } else {
      forwardDir.copy(this.curvePath.getTangentAt(Math.min(0.999, Math.max(0.001, u))));
    }
    forwardDir.y = 0;
    if (forwardDir.lengthSq() < 1e-6) {
      forwardDir.set(0, 0, -1);
    } else {
      forwardDir.normalize();
    }
    forwardDir.y = -0.045;
    forwardDir.normalize();

    const blendZone = 2.4;
    if (this.goalLookTarget && remainingDist < blendZone) {
      const toGoal = new THREE.Vector3().subVectors(this.goalLookTarget, pos);
      if (toGoal.lengthSq() > 0.04) {
        toGoal.normalize();
        const t = THREE.MathUtils.clamp(1 - remainingDist / blendZone, 0, 1);
        const smoothT = t * t * (3 - 2 * t);
        forwardDir.lerp(toGoal, smoothT).normalize();
      }
    }

    return forwardDir;
  }

  /**
   * 基準進行方向にユーザーの首振り（yaw / pitch オフセット）を加えた最終視線方向を適用
   */
  _applyCameraLook(pos) {
    const baseDir = this.currentLookDir;
    const baseYaw = Math.atan2(baseDir.x, baseDir.z);
    const basePitch = Math.asin(THREE.MathUtils.clamp(baseDir.y, -0.98, 0.98));

    const finalYaw = baseYaw + this.lookYawOffset;
    const finalPitch = THREE.MathUtils.clamp(
      basePitch + this.lookPitchOffset,
      -THREE.MathUtils.degToRad(50),
      THREE.MathUtils.degToRad(45)
    );

    const cosP = Math.cos(finalPitch);
    const finalDir = new THREE.Vector3(
      cosP * Math.sin(finalYaw),
      Math.sin(finalPitch),
      cosP * Math.cos(finalYaw)
    );

    this.camera.lookAt(pos.clone().addScaledVector(finalDir, 3.0));
  }

  _snapCameraTo(u) {
    if (!this.curvePath) return;
    const pos = this.curvePath.getPointAt(u);
    const desiredDir = this._computeDesiredLookDirection(u, pos);
    this.camera.position.copy(pos);
    this.currentLookDir.copy(desiredDir);
    this.initializedLookDir = true;
    this.lookYawOffset = this.targetYawOffset;
    this.lookPitchOffset = this.targetPitchOffset;
    this._applyCameraLook(pos);
  }

  _updateCameraPose(dt) {
    const pos = this.curvePath.getPointAt(this.u);
    const desiredDir = this._computeDesiredLookDirection(this.u, pos);
    this.camera.position.copy(pos);

    if (!this.initializedLookDir) {
      this.currentLookDir.copy(desiredDir);
      this.initializedLookDir = true;
    } else {
      const smooth = 1 - Math.exp(-dt * 5.0);
      this.currentLookDir.lerp(desiredDir, smooth).normalize();
    }

    // 首振りオフセットを最短角度で滑らかに追従
    const lookSmooth = 1 - Math.exp(-dt * 14.0);
    let yawDiff = this.targetYawOffset - this.lookYawOffset;
    while (yawDiff > Math.PI) yawDiff -= Math.PI * 2;
    while (yawDiff < -Math.PI) yawDiff += Math.PI * 2;
    this.lookYawOffset += yawDiff * lookSmooth;
    this.lookPitchOffset += (this.targetPitchOffset - this.lookPitchOffset) * lookSmooth;

    this._applyCameraLook(pos);
  }

  _updateStopIndex() {
    if (this.stops.length === 0) {
      this.currentStopIndex = 0;
      return;
    }
    let idx = 0;
    for (let i = 0; i < this.stops.length; i++) {
      if (this.u >= this.stops[i].u - 0.015) {
        idx = i;
      }
    }
    this.currentStopIndex = idx;
  }

  _emitState() {
    const currentStop = this.stops[this.currentStopIndex] || null;
    const remainingMeters = Math.max(0, (1 - this.u) * this.totalLength);
    this.onStateChange({
      active: this.active,
      hasRoute: this.hasRoute(),
      isPlaying: this.isPlaying,
      isStepping: this.targetU !== null,
      isLookingAway: this._isLookingAway(),
      u: this.u,
      totalLength: this.totalLength,
      remainingMeters,
      routeTitle: this.routeTitle || '',
      stopIndex: this.currentStopIndex,
      stopCount: this.stops.length,
      stopLabel: currentStop?.label || '',
      instruction: currentStop?.instruction || '',
      canPrev: this.u > 0.01,
      canNext: this.u < 0.99,
    });
  }
}
