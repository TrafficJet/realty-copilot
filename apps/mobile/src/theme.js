// Look of the app: quiet, light, lots of air. One accent (green) for "live", black for the main action.
export const C = {
  bg: '#f2f2f7', card: '#ffffff', text: '#111114', dim: '#636366', faint: '#8e8e93', line: '#e5e5ea',
  green: '#16a34a', greenDark: '#166534', greenSoft: '#e8f6ee', red: '#d70015', redSoft: '#fdecee', black: '#111114', white: '#ffffff',
  amber: '#8a5a00', amberSoft: '#fff4d6', overlay: 'rgba(0,0,0,0.38)',
};
export const R = { card: 18, btn: 14, chip: 999, tile: 12 };
export const F = {
  h1: { fontSize: 30, lineHeight: 36, fontWeight: '800', color: C.text, letterSpacing: -0.4 },
  h2: { fontSize: 20, lineHeight: 26, fontWeight: '700', color: C.text },
  body: { fontSize: 17, lineHeight: 24, color: C.text },
  dim: { fontSize: 15, lineHeight: 21, color: C.dim },
  small: { fontSize: 13, lineHeight: 18, color: C.dim },
  label: { fontSize: 13, lineHeight: 18, color: C.dim },
  btn: { fontSize: 17, lineHeight: 22, fontWeight: '600' },
};
export const shadow = { shadowColor: '#000', shadowOpacity: 0.06, shadowRadius: 10, shadowOffset: { width: 0, height: 2 }, elevation: 1 };
export const FILL = { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0 };
// On a wide screen (tablet, unfolded phone) the content keeps a comfortable phone-like width in the middle.
export const COL = { width: '100%', maxWidth: 560, alignSelf: 'center' };
