/**
 * 3Dマップ上の丸アイコンピン用のアイコンSVGとカテゴリ配色定義
 */

const ICON_SVGS = {
  toilet_men: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="4.8" r="2.3" />
    <path d="M9 8.5h6a1.5 1.5 0 0 1 1.5 1.5v5.2h-2v6.3h-5v-6.3h-2V10A1.5 1.5 0 0 1 9 8.5z" />
  </svg>`,
  toilet_women: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="4.8" r="2.3" />
    <path d="M9.6 8.5h4.8l2.4 7.8h-2.3v5.2h-5v-5.2H7.2l2.4-7.8z" />
  </svg>`,
  toilet_family: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="11" cy="5" r="2" fill="currentColor" stroke="none" />
    <path d="M10.5 9v5h5l1.5 4.5" />
    <path d="M10.5 11.5h4" />
    <path d="M8.5 13a4.5 4.5 0 1 0 5.3 5.5" />
  </svg>`,
  nursing_room: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="12" cy="8.5" r="3.6" />
    <path d="M6.2 19.5a5.8 5.8 0 0 1 11.6 0" />
  </svg>`,
  uketukeki: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="4.5" y="5" width="15" height="14" rx="2" />
    <path d="M8.5 10h7" />
    <path d="M8.5 14h4.5" />
  </svg>`,
  cash_machine: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7.5 4.5L12 11l4.5-6.5" />
    <path d="M12 11v8.5" />
    <path d="M8.2 13.5h7.6" />
    <path d="M8.2 16.8h7.6" />
  </svg>`,
  elevator: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="4.5" y="3.5" width="15" height="17" rx="2" />
    <path d="M9.5 10.2L12 7.5l2.5 2.7" />
    <path d="M9.5 13.8L12 16.5l2.5-2.7" />
  </svg>`,
  stair: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M4.5 19h4.5v-4.5h4.5V10H18V5.5h2" />
  </svg>`,
  vending_machine: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="5.5" y="3.5" width="13" height="17" rx="2" />
    <path d="M9 8h6" />
    <path d="M9 12h6" />
    <path d="M9 16.5h4" />
  </svg>`,
  entrance: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M10 4h8a1.5 1.5 0 0 1 1.5 1.5v13A1.5 1.5 0 0 1 18 20h-8" />
    <path d="M4.5 12h10" />
    <path d="M11 8.5L14.5 12 11 15.5" />
  </svg>`,
  default: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
    <circle cx="12" cy="12" r="5" />
  </svg>`,
};

/**
 * 目的地情報から丸アイコンの色とSVGを返す
 * @param {{ id: string, category?: string }} dest
 * @returns {{ color: string, svg: string }}
 */
export function getDestinationIconSpec(dest) {
  const id = (dest?.id || '').toLowerCase();
  const cat = dest?.category || '';

  if (id.includes('toilet_men')) {
    return { color: '#1d4ed8', svg: ICON_SVGS.toilet_men };
  }
  if (id.includes('toilet_women')) {
    return { color: '#be185d', svg: ICON_SVGS.toilet_women };
  }
  if (id.includes('toilet_family') || id.includes('toilet')) {
    return { color: '#0e7490', svg: ICON_SVGS.toilet_family };
  }
  if (id.includes('nursing')) {
    return { color: '#c2597a', svg: ICON_SVGS.nursing_room };
  }
  if (id.includes('uketuke')) {
    return { color: '#1b365d', svg: ICON_SVGS.uketukeki };
  }
  if (id.includes('cash')) {
    return { color: '#0f766e', svg: ICON_SVGS.cash_machine };
  }
  if (id.includes('elevator')) {
    return { color: '#15803d', svg: ICON_SVGS.elevator };
  }
  if (id.includes('stair')) {
    return { color: '#2f6f4e', svg: ICON_SVGS.stair };
  }
  if (id.includes('vending')) {
    return { color: '#c2410c', svg: ICON_SVGS.vending_machine };
  }
  if (id.includes('entrance') || cat === '玄関') {
    return { color: '#334155', svg: ICON_SVGS.entrance };
  }
  return { color: '#0e7490', svg: ICON_SVGS.default };
}
