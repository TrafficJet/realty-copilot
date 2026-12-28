// The first screen: your listings, requests from buyers, and the "New listing" button.
import React, { useState } from 'react';
import { Image, Linking, Pressable, RefreshControl, ScrollView, Share as RNShare, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, COL, F, FILL, R, shadow } from './theme';
import { abs, call } from './api';
import { Banner, Btn, Chip, Note } from './ui';
import * as I from './icons';

const n = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
export const shareListing = (title, url) => RNShare.share({ message: `${title || 'Listing'}\n${abs(url)}` }).catch(() => {});

function ListingCard({ l, onEdit, onActive }) {
  const live = l.status === 'published', on = live && l.active !== false;
  const sub = [l.deal === 'rent' ? 'For rent' : 'For sale', l.location, l.price].filter(Boolean).join(' · ');
  return (
    <View style={st.card}>
      <Pressable onPress={() => onEdit(l.id)} accessibilityRole="button" accessibilityLabel={`Edit ${l.title || 'Untitled listing'}`} style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
        <View style={st.cover}>
          {l.cover ? <Image source={{ uri: abs(l.cover) }} style={[FILL, live && !on && { opacity: 0.55 }]} resizeMode="cover" />
            : <View style={st.nocover}><I.Camera size={40} color={C.faint} w={1.5} /><Text style={[F.small, { marginTop: 6 }]}>No photos yet</Text></View>}
          <Chip text={on ? 'Live' : live ? 'Not active' : 'Draft'} tone={on ? 'live' : 'dark'} style={st.coverChip} />
        </View>
        <View style={{ padding: 14, paddingBottom: live ? 10 : 14 }}>
          <Text style={[F.h2, { fontSize: 19 }]} numberOfLines={2}>{l.title || 'Untitled listing'}</Text>
          {sub ? <Text style={[F.dim, { marginTop: 2 }]} numberOfLines={2}>{sub}</Text> : null}
          <Text style={[F.small, { marginTop: 6 }]}>{n(l.photos, 'photo')}{live ? ` · ${n(l.views, 'view')} · ${n(l.leads, 'request')}` : ''}</Text>
        </View>
      </Pressable>
      {live ? <>
        <View style={st.activeRow}>
          <View style={{ flex: 1, paddingRight: 12 }}>
            <Text style={[F.body, { fontWeight: '600' }]}>{on ? 'Active' : 'Not active'}</Text>
            <Text style={F.small}>{on ? 'Clients see it as available' : 'The link opens with a “No longer available” note'}</Text>
          </View>
          <Switch value={on} onValueChange={(v) => onActive(l, v)} trackColor={{ true: C.green, false: '#d1d1d6' }} thumbColor={C.white} accessibilityLabel={`${l.title}: active`} />
        </View>
        <View style={st.actions}>
          <Btn small kind="plain" title="Share" style={{ flex: 1, marginRight: 8 }} icon={(c) => <I.Share size={18} color={c} />} onPress={() => shareListing(l.title, l.url)} />
          <Btn small kind="plain" title="Open" style={{ flex: 1 }} icon={(c) => <I.Eye size={18} color={c} />} onPress={() => Linking.openURL(abs(l.url)).catch(() => {})} />
        </View>
      </> : null}
    </View>
  );
}

export default function ListScreen({ S, leads, msg, onRefresh, onNew, onEdit, onAccount, setS }) {
  const ins = useSafeAreaInsets();
  const [pulling, setPulling] = useState(false), [err, setErr] = useState('');
  const u = S.usage, lim = S.limits, free = S.user.plan === 'free';
  const usage = free ? `Free · ${Math.min(u.listings, lim.listings)} of ${lim.listings} listings · ${Math.max(0, lim.edits - u.edits)} AI tidy-ups left` : 'Paid plan';

  async function setActive(l, on) {
    setS((s) => ({ ...s, listings: s.listings.map((x) => (x.id === l.id ? { ...x, active: on } : x)) }));     // show it at once, undo if the server says no
    const r = await call('/listings/' + l.id, { method: 'PUT', json: { active: on } });
    if (!r.ok) { setErr(r.error || 'Could not change it. Try again.'); setS((s) => ({ ...s, listings: s.listings.map((x) => (x.id === l.id ? { ...x, active: !on } : x)) })); } else setErr('');
  }
  const pull = async () => { setPulling(true); await onRefresh(); setPulling(false); };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <ScrollView contentContainerStyle={{ paddingTop: ins.top + 8, paddingHorizontal: 16, paddingBottom: ins.bottom + 110 }} refreshControl={<RefreshControl refreshing={pulling} onRefresh={pull} tintColor={C.dim} />}>
        <View style={COL}>
        <View style={st.top}>
          <View style={st.brand}><I.Mark size={26} /><Text style={st.brandT}>RealtyCopilot</Text></View>
          <Pressable onPress={onAccount} hitSlop={10} accessibilityRole="button" accessibilityLabel="Account" style={st.acct}><I.Person size={22} color={C.text} /></Pressable>
        </View>
        <Text style={[F.h1, { textAlign: 'center', marginTop: 14 }]} accessibilityRole="header">Listings</Text>
        <Text style={[F.small, { textAlign: 'center', marginTop: 4, marginBottom: 16 }]}>{usage}</Text>

        <Note text={err || msg} tone={err ? 'bad' : undefined} center style={{ marginBottom: 12 }} />
        {!S.user.signIn && S.listings.length > 0 ? <Banner text="Your listings are kept on this phone only. Add your e-mail to keep them safe." action="Add" onPress={onAccount} /> : null}

        {S.listings.map((l) => <ListingCard key={l.id} l={l} onEdit={onEdit} onActive={setActive} />)}

        {S.listings.length === 0 ? (
          <View style={st.empty}>
            <View style={st.emptyIcon}><I.Camera size={38} color={C.green} w={1.6} /></View>
            <Text style={[F.h2, { textAlign: 'center', marginTop: 14 }]}>Your first listing takes a few minutes</Text>
            {['Snap the rooms with your phone', 'Say or type a few words about the place', 'Share the link with your client'].map((t, i) => (
              <View key={i} style={st.how}><View style={st.howN}><Text style={{ color: C.white, fontWeight: '700' }}>{i + 1}</Text></View><Text style={[F.body, { flex: 1 }]}>{t}</Text></View>
            ))}
          </View>
        ) : null}

        {leads.length > 0 ? (
          <View style={{ marginTop: 10 }}>
            <Text style={[F.h2, { marginBottom: 10, textAlign: 'center' }]} accessibilityRole="header">Requests from buyers</Text>
            {leads.map((d, i) => {
              const c = String(d.contact || ''), href = /@/.test(c) ? 'mailto:' + c : /^[+\d][\d\s().-]{5,}$/.test(c) ? 'tel:' + c.replace(/[^+\d]/g, '') : '';
              return (
                <View key={i} style={st.lead}>
                  <Text style={F.body}><Text style={{ fontWeight: '700' }}>{d.name || 'No name'}</Text>{'  '}
                    <Text style={href ? { color: C.greenDark, textDecorationLine: 'underline' } : null} onPress={href ? () => Linking.openURL(href).catch(() => {}) : undefined}>{c}</Text></Text>
                  {d.message ? <Text style={[F.body, { marginTop: 4 }]}>{d.message}</Text> : null}
                  <Text style={[F.small, { marginTop: 6 }]}>{d.title} · {String(d.created).slice(0, 10)}</Text>
                </View>
              );
            })}
          </View>
        ) : null}
        </View>
      </ScrollView>

      <View style={[st.bar, { paddingBottom: Math.max(ins.bottom, 12) + 4 }]}>
        <View style={COL}><Btn title="New listing" icon={(c) => <I.Plus size={22} color={c} />} onPress={onNew} /></View>
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  brand: { flexDirection: 'row', alignItems: 'center' },
  brandT: { fontSize: 18, fontWeight: '800', color: C.text, marginLeft: 8, letterSpacing: -0.2 },
  acct: { position: 'absolute', right: 0, width: 44, height: 44, borderRadius: 22, backgroundColor: C.card, alignItems: 'center', justifyContent: 'center' },
  card: { backgroundColor: C.card, borderRadius: R.card, marginBottom: 14, overflow: 'hidden', ...shadow },
  cover: { aspectRatio: 16 / 10, backgroundColor: '#e9e9ee' },
  nocover: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  coverChip: { position: 'absolute', left: 12, top: 12 },
  activeRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: C.line },
  actions: { flexDirection: 'row', paddingHorizontal: 14, paddingBottom: 14 },
  empty: { backgroundColor: C.card, borderRadius: R.card, padding: 22, alignItems: 'stretch', ...shadow },
  emptyIcon: { alignSelf: 'center', width: 76, height: 76, borderRadius: 38, backgroundColor: C.greenSoft, alignItems: 'center', justifyContent: 'center' },
  how: { flexDirection: 'row', alignItems: 'center', marginTop: 14 },
  howN: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.black, alignItems: 'center', justifyContent: 'center', marginRight: 12 },
  lead: { backgroundColor: C.card, borderRadius: 14, padding: 14, marginBottom: 10 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 10, backgroundColor: C.bg, borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: C.line },
});
