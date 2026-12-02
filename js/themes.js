/**
 * 案C（大学病院トラッド）テーマ定義
 */
export const THEMES = {
  light: {
    id: 'light',
    name: 'ライトモード',
    sceneBg: 0xd6e9f8,
    routeLineColor: 0x00e2c2,
    routeLineWidth: 0.42,
    startBeaconColor: 0x15803d,
    goalBeaconColor: 0xb91c1c,
    sameBeaconColor: 0x00e2c2,
  },
  dark: {
    id: 'dark',
    name: 'ダークモード',
    sceneBg: 0x122033,
    routeLineColor: 0x00e2c2,
    routeLineWidth: 0.42,
    startBeaconColor: 0x22a06b,
    goalBeaconColor: 0xdc4a4a,
    sameBeaconColor: 0x00e2c2,
  },
};

export const DEFAULT_THEME_ID = 'light';
