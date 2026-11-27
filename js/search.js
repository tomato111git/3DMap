import Fuse from 'fuse.js';
import { findShortestPath } from './router.js';

/**
 * カタカナをひらがなへ正規化（表記ゆれ吸収用）
 */
function katakanaToHiragana(str) {
  return str.replace(/[\u30a1-\u30f6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

/**
 * 検索入力・インデックス共通の正規化（NFKC + 小文字 + ひらがな統一）
 */
export function normalizeQuery(input) {
  if (!input) return '';
  return katakanaToHiragana(String(input).normalize('NFKC').trim().toLowerCase());
}

/**
 * Fuse.js ベースの施設検索エンジンを作成する
 * - スペース区切りのフィールド横断 AND 検索
 * - 表記ゆれ・打ち間違いのあいまい検索
 * - 出発地選択時の最短経路距離順ソート
 */
export function createDestinationSearcher(destinations) {
  const indexedItems = (destinations || []).map((dest) => ({
    dest,
    name: normalizeQuery(dest.name),
    floor: normalizeQuery(dest.floor || ''),
    area: normalizeQuery(dest.area || ''),
    keywords: (dest.keywords || []).map((kw) => normalizeQuery(kw)),
  }));

  const fuse = new Fuse(indexedItems, {
    useExtendedSearch: true,
    includeScore: true,
    ignoreLocation: true,
    threshold: 0.35,
    keys: [
      { name: 'name', weight: 2.0 },
      { name: 'keywords', weight: 1.4 },
      { name: 'floor', weight: 1.0 },
      { name: 'area', weight: 1.0 },
    ],
  });

  /**
   * @param {string} rawQuery
   * @param {{ graph?: Map, fromId?: string }} [options]
   * @returns {Array<{ dest: object, score: number, distance: number | null, isCurrent: boolean, isNearest: boolean }>}
   */
  function search(rawQuery, { graph = null, fromId = '' } = {}) {
    const normalized = String(rawQuery || '').normalize('NFKC').trim();
    if (!normalized) return [];

    const tokens = normalized
      .split(/\s+/)
      .map((t) => katakanaToHiragana(t.toLowerCase()))
      .filter(Boolean);

    if (tokens.length === 0) return [];

    // 複数ワード時に name / floor / area / keywords を横断して AND 検索
    const fuseQuery = {
      $and: tokens.map((token) => ({
        $or: [
          { name: token },
          { floor: token },
          { area: token },
          { keywords: token },
        ],
      })),
    };

    const hits = fuse.search(fuseQuery);

    const results = hits.map((hit) => {
      const dest = hit.item.dest;
      const isCurrent = Boolean(fromId && dest.id === fromId);
      let distance = null;

      if (graph && fromId) {
        if (isCurrent) {
          distance = 0;
        } else {
          const pathRes = findShortestPath(graph, fromId, dest.id);
          if (pathRes) {
            distance = pathRes.distance;
          }
        }
      }

      return {
        dest,
        score: hit.score ?? 1,
        distance,
        isCurrent,
        isNearest: false,
      };
    });

    // 出発地が選択されていれば実ルート距離が近い順にソート
    if (graph && fromId) {
      results.sort((a, b) => {
        const aReachable = !a.isCurrent && a.distance !== null;
        const bReachable = !b.isCurrent && b.distance !== null;
        if (aReachable && bReachable) {
          return a.distance - b.distance;
        }
        if (aReachable !== bReachable) return aReachable ? -1 : 1;
        if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
        return a.score - b.score;
      });

      // 複数候補があり最短ルートが計算できた場合、最寄りの1件にフラグを付与
      if (results.length >= 2) {
        const nearest = results.find((r) => !r.isCurrent && r.distance !== null);
        if (nearest) {
          nearest.isNearest = true;
        }
      }
    }

    return results;
  }

  /**
   * 入力が空のときに表示する全施設一覧（基準点があれば距離付き・近い順）
   * prioritizeEntrance=true の場合は「正面玄関」を先頭に固定表示する
   */
  function listAll({ graph = null, fromId = '', prioritizeEntrance = false } = {}) {
    const isEntranceDest = (d) =>
      d.id.toLowerCase().includes('entrance') || d.name === '正面玄関';

    const results = (destinations || []).map((dest) => {
      const isCurrent = Boolean(fromId && dest.id === fromId);
      let distance = null;
      if (graph && fromId) {
        if (isCurrent) {
          distance = 0;
        } else {
          const pathRes = findShortestPath(graph, fromId, dest.id);
          if (pathRes) distance = pathRes.distance;
        }
      }
      return {
        dest,
        score: 0,
        distance,
        isCurrent,
        isNearest: false,
      };
    });

    if (graph && fromId) {
      results.sort((a, b) => {
        if (prioritizeEntrance) {
          const aEnt = isEntranceDest(a.dest) && !a.isCurrent;
          const bEnt = isEntranceDest(b.dest) && !b.isCurrent;
          if (aEnt !== bEnt) return aEnt ? -1 : 1;
        }
        const aReachable = !a.isCurrent && a.distance !== null;
        const bReachable = !b.isCurrent && b.distance !== null;
        if (aReachable && bReachable) return a.distance - b.distance;
        if (aReachable !== bReachable) return aReachable ? -1 : 1;
        if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
        return 0;
      });
    } else if (prioritizeEntrance) {
      results.sort((a, b) => {
        const aEnt = isEntranceDest(a.dest);
        const bEnt = isEntranceDest(b.dest);
        if (aEnt !== bEnt) return aEnt ? -1 : 1;
        return 0;
      });
    }

    return results;
  }

  return { search, listAll };
}
