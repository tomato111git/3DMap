#!/usr/bin/env python3
"""
病院3Dナビ マップデータ自動整合性チェックスクリプト
使い方:
  python3 check_map.py
  python3 check_map.py map_data.json

チェック項目:
  1. JSON構文・GLBファイル存在確認
  2. map_data.json 内の dest_* / room_* / edges が GLB に存在するか
  3. GLB に存在する dest_* / wp_* の登録漏れ・孤立ノードがないか
  4. ルートの二重登録（[A,B] と [A,B] / [B,A] の重複）・自己ループがないか
  5. 空間的な重複ルート（同一座標の重複ノード、直線上の重なりエッジ）がないか
  6. グラフ分断チェック（全目的地ペアが到達可能か）
  7. ノードの高さ（Y座標）異常値チェック
"""

import json
import math
import os
import struct
import sys
from collections import defaultdict, deque


# --- 行列計算ユーティリティ（GLBノードの正確なワールド座標を算出） ---
def quat_to_mat(q):
    x, y, z, w = q
    return [
        [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w), 0.0],
        [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w), 0.0],
        [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y), 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ]


def mat_mul(a, b):
    return [
        [sum(a[i][k] * b[k][j] for k in range(4)) for j in range(4)]
        for i in range(4)
    ]


def node_local_mat(node):
    if "matrix" in node:
        m = node["matrix"]
        return [[m[c * 4 + r] for c in range(4)] for r in range(4)]
    t = node.get("translation", [0.0, 0.0, 0.0])
    r = node.get("rotation", [0.0, 0.0, 0.0, 1.0])
    s = node.get("scale", [1.0, 1.0, 1.0])
    t_mat = [
        [1.0, 0.0, 0.0, t[0]],
        [0.0, 1.0, 0.0, t[1]],
        [0.0, 0.0, 1.0, t[2]],
        [0.0, 0.0, 0.0, 1.0],
    ]
    r_mat = quat_to_mat(r)
    s_mat = [
        [s[0], 0.0, 0.0, 0.0],
        [0.0, s[1], 0.0, 0.0],
        [0.0, 0.0, s[2], 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ]
    return mat_mul(mat_mul(t_mat, r_mat), s_mat)


def load_glb_nodes(glb_path):
    with open(glb_path, "rb") as f:
        header = f.read(12)
        if len(header) < 12:
            raise ValueError("GLBヘッダが不正です")
        magic, _version, _length = struct.unpack("<4sII", header)
        if magic != b"glTF":
            raise ValueError("glTF/GLB形式ではありません")
        chunk_len, chunk_type = struct.unpack("<II", f.read(8))
        if chunk_type != 0x4E4F534A:  # JSON
            raise ValueError("GLBのJSONチャンクが見つかりません")
        data = json.loads(f.read(chunk_len).decode("utf-8"))

    nodes = data.get("nodes", [])
    scene_idx = data.get("scene", 0)
    scenes = data.get("scenes", [])
    roots = scenes[scene_idx].get("nodes", []) if scenes else list(range(len(nodes)))

    identity = [
        [1.0, 0.0, 0.0, 0.0],
        [0.0, 1.0, 0.0, 0.0],
        [0.0, 0.0, 1.0, 0.0],
        [0.0, 0.0, 0.0, 1.0],
    ]

    all_names = {}
    duplicate_glb_names = []

    def visit(idx, parent_m):
        node = nodes[idx]
        world_m = mat_mul(parent_m, node_local_mat(node))
        name = node.get("name", "")
        if name:
            pos = (world_m[0][3], world_m[1][3], world_m[2][3])
            if name in all_names:
                duplicate_glb_names.append(name)
            all_names[name] = {
                "pos": pos,
                "has_mesh": "mesh" in node,
            }
        for child_idx in node.get("children", []):
            visit(child_idx, world_m)

    for root_idx in roots:
        visit(root_idx, identity)

    return all_names, duplicate_glb_names


def dist_3d(p1, p2):
    return math.sqrt(
        (p1[0] - p2[0]) ** 2 + (p1[1] - p2[1]) ** 2 + (p1[2] - p2[2]) ** 2
    )


def point_to_segment_dist_xz(pt, seg_a, seg_b):
    """XZ平面上で点 pt が線分 seg_a - seg_b の内側にある場合の垂線距離と射影係数 t を返す"""
    ax, az = seg_a[0], seg_a[2]
    bx, bz = seg_b[0], seg_b[2]
    px, pz = pt[0], pt[2]
    abx, abz = bx - ax, bz - az
    ab_len_sq = abx * abx + abz * abz
    if ab_len_sq < 1e-8:
        return math.hypot(px - ax, pz - az), 0.0
    t = ((px - ax) * abx + (pz - az) * abz) / ab_len_sq
    if t <= 0.02 or t >= 0.98:
        return float("inf"), t
    proj_x = ax + t * abx
    proj_z = az + t * abz
    return math.hypot(px - proj_x, pz - proj_z), t


def check_map(json_path="map_data.json"):
    errors = []
    warnings = []

    print(f"=== マップ整合性チェック開始: {json_path} ===\n")

    if not os.path.exists(json_path):
        print(f"[ERROR] {json_path} が見つかりません")
        return 1

    try:
        with open(json_path, "r", encoding="utf-8") as f:
            cfg = json.load(f)
    except json.JSONDecodeError as e:
        print(f"[ERROR] JSONの構文エラー: {e}")
        return 1

    base_dir = os.path.dirname(os.path.abspath(json_path))
    model_rel = cfg.get("modelFile", "")
    model_path = os.path.normpath(os.path.join(base_dir, model_rel))

    if not model_rel or not os.path.exists(model_path):
        print(f"[ERROR] modelFile が見つかりません: {model_rel} ({model_path})")
        return 1

    try:
        glb_nodes, dup_glb_names = load_glb_nodes(model_path)
    except Exception as e:
        print(f"[ERROR] GLB読み込み失敗: {e}")
        return 1

    glb_dests = sorted(n for n in glb_nodes if n.startswith("dest_"))
    glb_wps = sorted(n for n in glb_nodes if n.startswith("wp_"))
    glb_rooms = sorted(n for n in glb_nodes if n.startswith("room_"))
    glb_graph_nodes = set(glb_dests) | set(glb_wps)

    print(
        f"GLB確認: {os.path.basename(model_path)} "
        f"(dest_: {len(glb_dests)}個, wp_: {len(glb_wps)}個, room_: {len(glb_rooms)}個)"
    )

    for name in dup_glb_names:
        if name.startswith(("dest_", "wp_", "room_")):
            errors.append(f"GLB内に同名ノードが重複しています: {name}")

    # --- 1. destinations の整合性チェック ---
    destinations = cfg.get("destinations", [])
    seen_dest_ids = set()
    json_dest_ids = set()

    for idx, d in enumerate(destinations):
        did = d.get("id", "")
        room_id = d.get("roomId")
        name = d.get("name", "")
        if not did:
            errors.append(f"destinations[{idx}] に id がありません")
            continue
        if did in seen_dest_ids:
            errors.append(f"destinations 内で id が重複しています: {did}")
        seen_dest_ids.add(did)
        json_dest_ids.add(did)

        if did not in glb_nodes:
            errors.append(f"destinations の id '{did}' が GLB 内に存在しません")
        if not name:
            warnings.append(f"destinations の '{did}' に日本語名 (name) が未設定です")
        if room_id and room_id not in glb_nodes:
            errors.append(f"destinations['{did}'] の roomId '{room_id}' が GLB 内に存在しません")
        if not d.get("floor"):
            warnings.append(f"destinations['{did}'] に floor（階数）が未設定です")
        if not d.get("area"):
            warnings.append(f"destinations['{did}'] に area（棟・エリア）が未設定です")
        if not isinstance(d.get("keywords"), list) or len(d.get("keywords")) == 0:
            warnings.append(f"destinations['{did}'] に検索用 keywords が未設定です")

    # GLBにあるのに map_data.json に未登録の dest_*
    unregistered_dests = sorted(set(glb_dests) - json_dest_ids)
    for did in unregistered_dests:
        warnings.append(f"GLBにある '{did}' が map_data.json の destinations に未登録です")

    # --- 2. edges の存在・重複・自己ループチェック ---
    edges = cfg.get("edges", [])
    seen_edges = {}
    adjacency = defaultdict(set)

    for idx, edge in enumerate(edges):
        if not isinstance(edge, list) or len(edge) != 2:
            errors.append(f"edges[{idx}] の形式が不正です（[nodeA, nodeB] である必要があります）: {edge}")
            continue

        a, b = edge
        if a == b:
            errors.append(f"edges[{idx}] が自己ループになっています: [{a}, {b}]")
            continue

        missing = []
        if a not in glb_nodes:
            missing.append(a)
        if b not in glb_nodes:
            missing.append(b)
        if missing:
            errors.append(f"edges[{idx}] [{a}, {b}] に GLB 未存在のノードがあります: {', '.join(missing)}")
            continue

        key = tuple(sorted((a, b)))
        if key in seen_edges:
            prev_idx, prev_pair = seen_edges[key]
            errors.append(
                f"ルートが二重登録されています: edges[{prev_idx}] {prev_pair} と edges[{idx}] [{a}, {b}]"
            )
            continue

        seen_edges[key] = (idx, [a, b])
        adjacency[a].add(b)
        adjacency[b].add(a)

    # --- 3. 空間的な重複ルートチェック（近接重複ノード・一直線上の重なりエッジ） ---
    graph_node_list = sorted(glb_graph_nodes)
    for i in range(len(graph_node_list)):
        for j in range(i + 1, len(graph_node_list)):
            n1, n2 = graph_node_list[i], graph_node_list[j]
            d = dist_3d(glb_nodes[n1]["pos"], glb_nodes[n2]["pos"])
            if d < 0.25:
                warnings.append(
                    f"ノードがほぼ同じ位置に二重配置されています: {n1} と {n2} (距離 {d:.2f}m)"
                )

    # エッジ (a, b) の線分上に別のノード c がほぼ乗っており、迂回/二重線になっているケースを検出
    for (a, b), (edge_idx, orig_pair) in seen_edges.items():
        pos_a = glb_nodes[a]["pos"]
        pos_b = glb_nodes[b]["pos"]
        for c in graph_node_list:
            if c == a or c == b:
                continue
            pos_c = glb_nodes[c]["pos"]
            if abs(pos_c[1] - (pos_a[1] + pos_b[1]) * 0.5) > 0.6:
                continue
            perp_dist, _t = point_to_segment_dist_xz(pos_c, pos_a, pos_b)
            if perp_dist < 0.35:
                # 実際に a -> c -> b も繋がっていれば明確な二重ルート、そうでなくても通過点飛び越しの可能性
                if c in adjacency[a] and b in adjacency[c]:
                    errors.append(
                        f"直線上でルートが二重に重なっています: edges[{edge_idx}] {orig_pair} が "
                        f"経由点 {c}（{a}-{c}-{b}）の上を直接貫通しています (ズレ {perp_dist:.2f}m)"
                    )
                else:
                    warnings.append(
                        f"edges[{edge_idx}] {orig_pair} がノード {c} のほぼ真上（ズレ {perp_dist:.2f}m）を通過しています（接続漏れまたは二重線の可能性）"
                    )

    # --- 4. 孤立ノード & 連結性（全目的地間到達可能性）チェック ---
    isolated_nodes = sorted(n for n in glb_graph_nodes if len(adjacency[n]) == 0)
    for n in isolated_nodes:
        warnings.append(f"どことも繋がっていない孤立ノードがあります: {n}")

    # 連結成分の分解
    visited = set()
    components = []
    for n in sorted(adjacency.keys()):
        if n in visited:
            continue
        comp = []
        q = deque([n])
        visited.add(n)
        while q:
            curr = q.popleft()
            comp.append(curr)
            for nxt in adjacency[curr]:
                if nxt not in visited:
                    visited.add(nxt)
                    q.append(nxt)
        components.append(sorted(comp))

    if len(components) > 1:
        errors.append(f"経路グラフが {len(components)} 個のグループに分断されています:")
        for ci, comp in enumerate(components, 1):
            dests_in_comp = [x for x in comp if x.startswith("dest_")]
            errors.append(
                f"  グループ{ci} ({len(comp)}ノード / 目的地: {dests_in_comp or 'なし'}): {', '.join(comp[:6])}"
                + (" ..." if len(comp) > 6 else "")
            )

    # 全 destinations ペア到達確認
    dest_list = [d["id"] for d in destinations if d.get("id") in glb_nodes]
    unreachable_pairs = []
    for i in range(len(dest_list)):
        start = dest_list[i]
        # BFS
        seen = {start}
        q = deque([start])
        while q:
            u = q.popleft()
            for v in adjacency[u]:
                if v not in seen:
                    seen.add(v)
                    q.append(v)
        for j in range(i + 1, len(dest_list)):
            goal = dest_list[j]
            if goal not in seen:
                unreachable_pairs.append((start, goal))

    if unreachable_pairs:
        errors.append(
            f"到達できない目的地ペアが {len(unreachable_pairs)} 組あります "
            f"(例: {unreachable_pairs[0][0]} <-> {unreachable_pairs[0][1]})"
        )

    # --- 5. 高さ（Y座標）異常チェック ---
    ys = sorted(glb_nodes[n]["pos"][1] for n in glb_graph_nodes)
    if ys:
        median_y = ys[len(ys) // 2]
        for n in graph_node_list:
            y = glb_nodes[n]["pos"][1]
            if abs(y - median_y) > 0.5:
                warnings.append(
                    f"ノード '{n}' の高さが他と大きく異なります (Y={y:.2f}m, 中央値={median_y:.2f}m)"
                )

    # --- 結果サマリー出力 ---
    print(f"登録済み目的地: {len(destinations)}件 / 経路エッジ: {len(edges)}本\n")

    if errors:
        print(f"❌ エラー ({len(errors)}件):")
        for e in errors:
            print(f"  - {e}")
        print()

    if warnings:
        print(f"⚠️ 警告 ({len(warnings)}件):")
        for w in warnings:
            print(f"  - {w}")
        print()

    if not errors and not warnings:
        print("✅ すべて正常です！（ID一致・二重ルートなし・全目的地到達可能・高さ正常）")
    elif not errors:
        print("✅ 致命的なエラーはありません（上記の警告のみ確認してください）")
    else:
        print("⛔ エラーを修正してから再度チェックしてください。")

    return 1 if errors else 0


if __name__ == "__main__":
    target = sys.argv[1] if len(sys.argv) > 1 else "map_data.json"
    sys.exit(check_map(target))
