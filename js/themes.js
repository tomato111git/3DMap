/**
 * 案C（大学病院トラッド）のライト／ダーク テーマ定義
 */
export const THEMES = {
  light: {
    id: 'light',
    name: 'ライトモード',
    sceneBg: 0xd6e9f8,
    arrowFill: '#1b365d',
    arrowInner: '#1b365d',
    arrowStroke: '#ffffff',
    arrowShadow: 'rgba(15, 23, 42, 0.18)',
    arrowSize: 0.72,
    ribbonColor: 0x1b365d,
    ribbonOpacity: 0.2,
    startBeaconColor: 0x15803d,
    goalBeaconColor: 0xb91c1c,
    sameBeaconColor: 0x1b365d,
  },
  dark: {
    id: 'dark',
    name: 'ダークモード',
    sceneBg: 0x122033,
    arrowFill: '#3b78b8',
    arrowInner: '#4b8cd0',
    arrowStroke: '#ffffff',
    arrowShadow: 'rgba(0, 0, 0, 0.32)',
    arrowSize: 0.72,
    ribbonColor: 0x4b8cd0,
    ribbonOpacity: 0.24,
    startBeaconColor: 0x22a06b,
    goalBeaconColor: 0xdc4a4a,
    sameBeaconColor: 0x4b8cd0,
  },
};

export const DEFAULT_THEME_ID = 'light';
