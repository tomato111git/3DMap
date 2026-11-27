/**
 * 無向グラフの構築とダイクストラ法による最短経路探索
 */

/**
 * エッジ一覧とノードのワールド座標から重み付き無向グラフを構築する
 * @param {Array<[string, string]>} edges
 * @param {Map<string, import('three').Vector3>} nodePositions
 * @returns {Map<string, Array<{ to: string, weight: number }>>}
 */
export function buildGraph(edges, nodePositions) {
  const adjacency = new Map();

  const ensureNode = (id) => {
    if (!adjacency.has(id)) {
      adjacency.set(id, []);
    }
  };

  for (const [a, b] of edges) {
    const posA = nodePositions.get(a);
    const posB = nodePositions.get(b);

    if (!posA || !posB) {
      console.warn(
        `[router] グラフエッジ (${a} - ${b}) のノードが3Dモデル内に見つかりません。`
      );
      continue;
    }

    const dist = posA.distanceTo(posB);
    ensureNode(a);
    ensureNode(b);

    adjacency.get(a).push({ to: b, weight: dist });
    adjacency.get(b).push({ to: a, weight: dist });
  }

  return adjacency;
}

/**
 * ダイクストラ法で startId から endId への最短経路を計算する
 * @param {Map<string, Array<{ to: string, weight: number }>>} graph
 * @param {string} startId
 * @param {string} endId
 * @returns {{ path: string[], distance: number } | null}
 */
export function findShortestPath(graph, startId, endId) {
  if (!startId || !endId) return null;
  if (!graph.has(startId) || !graph.has(endId)) return null;

  if (startId === endId) {
    return { path: [startId], distance: 0 };
  }

  const distances = new Map();
  const previous = new Map();
  const unvisited = new Set(graph.keys());

  for (const nodeId of unvisited) {
    distances.set(nodeId, Infinity);
  }
  distances.set(startId, 0);

  while (unvisited.size > 0) {
    // 未訪問ノードの中から最小距離のノードを取得
    let current = null;
    let minDist = Infinity;
    for (const nodeId of unvisited) {
      const d = distances.get(nodeId);
      if (d < minDist) {
        minDist = d;
        current = nodeId;
      }
    }

    if (current === null || minDist === Infinity) {
      break;
    }

    if (current === endId) {
      break;
    }

    unvisited.delete(current);

    const neighbors = graph.get(current) || [];
    for (const { to, weight } of neighbors) {
      if (!unvisited.has(to)) continue;
      const alt = minDist + weight;
      if (alt < distances.get(to)) {
        distances.set(to, alt);
        previous.set(to, current);
      }
    }
  }

  const totalDistance = distances.get(endId);
  if (totalDistance === undefined || totalDistance === Infinity) {
    return null;
  }

  // 経路を復元
  const path = [];
  let step = endId;
  while (step !== undefined) {
    path.unshift(step);
    if (step === startId) break;
    step = previous.get(step);
  }

  if (path[0] !== startId) {
    return null;
  }

  return { path, distance: totalDistance };
}

/**
 * URLクエリパラメータなどで渡されたIDを大文字小文字を区別せず正規化する
 * @param {Array<{ id: string }>} destinations
 * @param {string | null} rawId
 * @returns {string | null}
 */
export function resolveDestinationId(destinations, rawId) {
  if (!rawId) return null;
  const normalized = rawId.trim().toLowerCase();
  const exact = destinations.find((d) => d.id.toLowerCase() === normalized);
  if (exact) return exact.id;

  // 旧形式 (?from=dest_uketukeki) から新形式 (dest_007_1f_uketukeki) への後方互換フォールバック
  if (normalized.startsWith('dest_')) {
    const suffix = normalized.slice('dest_'.length);
    const bySuffix = destinations.find((d) =>
      d.id.toLowerCase().endsWith(`_${suffix}`)
    );
    if (bySuffix) return bySuffix.id;
  }

  return null;
}
