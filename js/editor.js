import * as THREE from 'three';

/**
 * Blenderで配置済みの dest_* / wp_* 同士を真上視点でクリックして接続・解除し、
 * 更新後の map_data.json をクリップボードにコピーできる経路接続エディタ
 */
export class RouteEditor {
  /**
   * @param {object} options
   * @param {THREE.Scene} options.scene
   * @param {THREE.PerspectiveCamera} options.camera
   * @param {HTMLElement} options.domElement
   * @param {() => object} options.getMapData
   * @param {() => Map<string, THREE.Vector3>} options.getNodePositions
   * @param {() => void} options.onGraphChanged
   * @param {(info: object) => void} options.onEditorStateChange
   */
  constructor(options) {
    this.scene = options.scene;
    this.camera = options.camera;
    this.domElement = options.domElement;
    this.getMapData = options.getMapData;
    this.getNodePositions = options.getNodePositions;
    this.onGraphChanged = options.onGraphChanged;
    this.onEditorStateChange = options.onEditorStateChange || (() => { });

    this.enabled = false;
    this.selectedNodeId = null;
    this.hoveredNodeId = null;

    // Undo 用履歴スタック（エッジ一覧のスナップショット）
    this.history = [];

    // クリック判定・レイキャスト用
    this.raycaster = new THREE.Raycaster();
    this.pointerDownPos = new THREE.Vector2();
    this.pointerMoved = false;

    // 選択中ノードのハイライトリング
    this.selectionRing = this._createRing(0xfacc15, 0.5, 0.72);
    this.selectionRing.visible = false;
    this.scene.add(this.selectionRing);

    // ホバー中ノードのリング
    this.hoverRing = this._createRing(0x38bdf8, 0.44, 0.58);
    this.hoverRing.visible = false;
    this.scene.add(this.hoverRing);

    // クリック対象となるデバッグ球体リスト（main.js から同期される）
    this.nodeMarkerMeshes = [];

    this._onPointerDown = this._handlePointerDown.bind(this);
    this._onPointerMove = this._handlePointerMove.bind(this);
    this._onPointerUp = this._handlePointerUp.bind(this);

    this.domElement.addEventListener('pointerdown', this._onPointerDown);
    this.domElement.addEventListener('pointermove', this._onPointerMove);
    this.domElement.addEventListener('pointerup', this._onPointerUp);
  }

  /**
   * main.js が再生成したノード球体メッシュ群をレイキャスト対象として登録
   * @param {THREE.Mesh[]} meshes
   */
  setNodeMarkerMeshes(meshes) {
    this.nodeMarkerMeshes = meshes || [];
  }

  setEnabled(enabled) {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.clearSelection();
      this.hoveredNodeId = null;
      this.hoverRing.visible = false;
    }
    this.domElement.style.cursor = this.enabled ? 'pointer' : '';
    this._emitState(
      this.enabled
        ? '真上視点に切替済み：2つの点を順にクリックで接続 / 接続解除（ドラッグで移動・ホイールで拡大縮小）'
        : 'エディタOFF'
    );
  }

  clearSelection() {
    this.selectedNodeId = null;
    this.selectionRing.visible = false;
    this._emitState();
  }

  /**
   * 1手前の接続状態に戻す
   */
  undo() {
    if (this.history.length === 0) return;
    const prevEdges = this.history.pop();
    const mapData = this.getMapData();
    mapData.edges = prevEdges;
    this.clearSelection();
    this.onGraphChanged();
    this._emitState('直前の接続操作を取り消しました');
  }

  /**
   * 更新済みの map_data.json 文字列を生成する
   * ※ 現在のGLBに存在しない古いノードを含むエッジは自動で除外する
   */
  exportJsonString() {
    const mapData = this.getMapData();
    const nodePositions = this.getNodePositions();
    const validEdges = (mapData.edges || []).filter(
      ([a, b]) => nodePositions.has(a) && nodePositions.has(b)
    );
    const output = {
      modelFile: mapData.modelFile,
      floor: mapData.floor,
      destinations: mapData.destinations,
      edges: validEdges,
    };
    return JSON.stringify(output, null, 2);
  }

  _createRing(colorHex, innerR, outerR) {
    const geo = new THREE.RingGeometry(innerR, outerR, 28);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      side: THREE.DoubleSide,
      depthTest: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 999;
    return mesh;
  }

  _selectNode(nodeId) {
    const pos = this.getNodePositions().get(nodeId);
    if (!pos) return;
    this.selectedNodeId = nodeId;
    this.selectionRing.position.set(pos.x, pos.y + 0.08, pos.z);
    this.selectionRing.visible = true;
  }

  _pushHistory() {
    const mapData = this.getMapData();
    this.history.push(mapData.edges.map(([a, b]) => [a, b]));
    if (this.history.length > 50) {
      this.history.shift();
    }
  }

  _toggleEdge(idA, idB) {
    if (idA === idB) return { action: 'noop' };
    const mapData = this.getMapData();
    const idx = mapData.edges.findIndex(
      ([a, b]) => (a === idA && b === idB) || (a === idB && b === idA)
    );

    this._pushHistory();
    if (idx >= 0) {
      mapData.edges.splice(idx, 1);
      this.onGraphChanged();
      return { action: 'removed' };
    } else {
      mapData.edges.push([idA, idB]);
      this.onGraphChanged();
      return { action: 'added' };
    }
  }

  _getNormalizedPointer(event) {
    const rect = this.domElement.getBoundingClientRect();
    return new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
  }

  _pickNodeAtEvent(event) {
    const ndc = this._getNormalizedPointer(event);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.nodeMarkerMeshes, false);
    return hits.length > 0 ? hits[0].object.userData?.nodeId || null : null;
  }

  _handlePointerDown(event) {
    if (!this.enabled || event.button !== 0) return;
    this.pointerDownPos.set(event.clientX, event.clientY);
    this.pointerMoved = false;
  }

  _handlePointerMove(event) {
    if (!this.enabled) return;

    if (event.buttons & 1) {
      const dist = Math.hypot(
        event.clientX - this.pointerDownPos.x,
        event.clientY - this.pointerDownPos.y
      );
      if (dist > 6) {
        this.pointerMoved = true;
      }
    }

    // ホバー中のノードをハイライト表示
    const hoveredId = this._pickNodeAtEvent(event);
    if (hoveredId !== this.hoveredNodeId) {
      this.hoveredNodeId = hoveredId;
      if (hoveredId) {
        const pos = this.getNodePositions().get(hoveredId);
        if (pos) {
          this.hoverRing.position.set(pos.x, pos.y + 0.06, pos.z);
          this.hoverRing.visible = true;
        }
        this.domElement.style.cursor = 'pointer';
      } else {
        this.hoverRing.visible = false;
        this.domElement.style.cursor = 'grab';
      }
      this._emitState();
    }
  }

  _handlePointerUp(event) {
    if (!this.enabled || event.button !== 0 || this.pointerMoved) return;

    const hitNodeId = this._pickNodeAtEvent(event);

    if (!hitNodeId) {
      if (this.selectedNodeId) {
        this.clearSelection();
        this._emitState('選択を解除しました');
      }
      return;
    }

    if (!this.selectedNodeId) {
      this._selectNode(hitNodeId);
      this._emitState(`接続元を選択: ${hitNodeId}（つなぎたい次の点をクリック）`);
    } else if (this.selectedNodeId === hitNodeId) {
      this.clearSelection();
      this._emitState('選択を解除しました');
    } else {
      const fromId = this.selectedNodeId;
      const res = this._toggleEdge(fromId, hitNodeId);
      // 連続で経路を繋ぎやすいよう、クリックした点を次の接続元にする
      this._selectNode(hitNodeId);
      if (res.action === 'added') {
        this._emitState(`接続を追加: ${fromId} — ${hitNodeId}`);
      } else if (res.action === 'removed') {
        this._emitState(`接続を解除: ${fromId} — ${hitNodeId}`);
      }
    }
  }

  _emitState(message) {
    const mapData = this.getMapData();
    this.onEditorStateChange({
      enabled: this.enabled,
      selectedNodeId: this.selectedNodeId,
      hoveredNodeId: this.hoveredNodeId,
      edgeCount: mapData?.edges?.length || 0,
      canUndo: this.history.length > 0,
      message: message ?? null,
    });
  }
}
