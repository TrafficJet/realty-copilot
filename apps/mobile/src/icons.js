import React from 'react';
import Svg, { Path, Rect, Circle } from 'react-native-svg';

const S = ({ size = 24, color = '#111114', w = 1.9, children }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={w} strokeLinecap="round" strokeLinejoin="round">{children}</Svg>
);
export const Mark = ({ size = 28, color = '#16a34a', bg }) => (
  <Svg width={size} height={size} viewBox="0 0 96 96">
    {bg ? <Rect width="96" height="96" rx="21" fill={bg} /> : null}
    <Path d="M16 44 48 16l32 28M28 56v24M68 56v24M40 80h16" fill="none" stroke={color} strokeWidth={bg ? 6.5 : 10} strokeLinecap="round" strokeLinejoin="round" transform={bg ? 'translate(14.4 14.4) scale(.7)' : undefined} />
  </Svg>
);
export const Camera = (p) => <S {...p}><Path d="M4 8.5A2.5 2.5 0 0 1 6.5 6h1.2l1.2-1.8h6.2L16.3 6h1.2A2.5 2.5 0 0 1 20 8.5v8a2.5 2.5 0 0 1-2.5 2.5h-11A2.5 2.5 0 0 1 4 16.5z" /><Circle cx="12" cy="12.5" r="3.4" /></S>;
export const Photos = (p) => <S {...p}><Rect x="3.5" y="5" width="17" height="14" rx="2.5" /><Path d="m4 16 4.5-4.5 4 4 3-3L20 17" /><Circle cx="9" cy="9.5" r="1.2" /></S>;
export const Plus = (p) => <S w={2.2} {...p}><Path d="M12 5v14M5 12h14" /></S>;
export const Mic = (p) => <S {...p}><Rect x="9" y="3" width="6" height="11" rx="3" /><Path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></S>;
export const Stop = ({ size = 24, color = '#fff' }) => <Svg width={size} height={size} viewBox="0 0 24 24"><Rect x="6.5" y="6.5" width="11" height="11" rx="2.5" fill={color} /></Svg>;
export const Share = (p) => <S w={2} {...p}><Path d="M12 15V4M8 7.5l4-4 4 4M6 11.5v6A2.5 2.5 0 0 0 8.5 20h7a2.5 2.5 0 0 0 2.5-2.5v-6" /></S>;
export const Back = (p) => <S w={2.2} {...p}><Path d="m15 5-7 7 7 7" /></S>;
export const Chevron = (p) => <S w={2} {...p}><Path d="m9 5 7 7-7 7" /></S>;
export const Down = (p) => <S w={2} {...p}><Path d="m5 9 7 7 7-7" /></S>;
export const Person = (p) => <S {...p}><Circle cx="12" cy="8.5" r="3.6" /><Path d="M4.5 20a7.5 7.5 0 0 1 15 0" /></S>;
export const Check = (p) => <S w={2.4} {...p}><Path d="m5 12.5 4.5 4.5L19 7.5" /></S>;
export const Close = (p) => <S w={2.2} {...p}><Path d="M6 6l12 12M18 6 6 18" /></S>;
export const Sparkle = (p) => <S {...p}><Path d="M12 3.5 13.8 9l5.7 1.9-5.7 1.9L12 18.5l-1.8-5.7L4.5 10.9 10.2 9z" /><Path d="M19 16.5v3M17.5 18h3" /></S>;
export const Eye = (p) => <S {...p}><Path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><Circle cx="12" cy="12" r="2.8" /></S>;
export const Trash = (p) => <S {...p}><Path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12a1.5 1.5 0 0 0 1.5 1.4h6.4a1.5 1.5 0 0 0 1.5-1.4l.8-12M10 11v5.5M14 11v5.5" /></S>;
export const Copy = (p) => <S {...p}><Rect x="8.5" y="8.5" width="11" height="11" rx="2.2" /><Path d="M15.5 8.5V6.7a2.2 2.2 0 0 0-2.2-2.2H6.7a2.2 2.2 0 0 0-2.2 2.2v6.6a2.2 2.2 0 0 0 2.2 2.2h1.8" /></S>;
export const Sort = (p) => <S {...p}><Path d="M7 5v14M4 16l3 3 3-3M17 19V5M14 8l3-3 3 3" /></S>;
