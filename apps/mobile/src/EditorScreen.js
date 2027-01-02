// One listing: photos, the agent's words (typed or spoken), the details, and sharing.
import React, { useEffect, useReducer, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Image, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { C, COL, F, R } from './theme';
import { KIND_LABEL, LONG_EDGE, MAX_TALK, PTYPES } from './config';
import { abs, call, send } from './api';
import { Btn, Card, Chip, Confirm, Field, Note, Segmented, Sheet, Step, SwitchRow } from './ui';

import { shareListing } from './ListScreen';
import * as I from './icons';

const LEVEL_TEXT = {
  1: 'Clutter and personal items removed, light balanced, picture straightened, grass tidied.',
  2: 'Level 1, plus: clean walls, floors and exterior, cobwebs and dirt gone, small marks touched up, an even green lawn.',
  3: 'Level 2, plus: fresh-looking paint and floors, clear windows, lush lawn, brighter sky and light. Holes and broken parts always stay.',
};

const FIELDS = ['title', 'location', 'ptype', 'price', 'sqft', 'beds', 'baths', 'features', 'description', 'notes'];
const EMPTY = { title: '', location: '', ptype: 'Single-family home', price: '', sqft: '', beds: '', baths: '', features: '', description: '', notes: '' };
const VOICE = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1, bitRate: 48000 };      // speech: small file, clear enough
const IDLE_SAY = 'Type here, or tap the microphone and talk';
const LOOK_NAMES = { classic: 'Classic', magazine: 'Magazine', gallery: 'Gallery' };
const LOOK_HINT = { classic: 'Big first photo, the rest in a grid', magazine: 'The first photo fills the top, large photos below', gallery: 'Photos to swipe through, key numbers as tiles' };
// A tiny drawing of each layout, so the choice is made by eye.
function LookThumb({ kind, dark }) {
  const bg = dark ? '#0f0f12' : '#ffffff', ink = dark ? '#f5f5f7' : '#111114', soft = dark ? '#2c2c31' : '#d9d9de';
  const line = (w, mt = 3) => <View style={{ width: w, height: 3, borderRadius: 2, backgroundColor: ink, marginTop: mt, opacity: 0.85 }} />;
  const box = (st) => <View style={[{ backgroundColor: soft, borderRadius: 3 }, st]} />;
  return (
    <View style={{ width: 64, height: 84, borderRadius: 8, backgroundColor: bg, borderWidth: 1, borderColor: dark ? '#2c2c31' : '#e5e5ea', padding: kind === 'magazine' ? 0 : 6, overflow: 'hidden' }}>
      {kind === 'classic' ? <>{line(34, 0)}{line(22)}{box({ height: 28, marginTop: 5 })}<View style={{ flexDirection: 'row', marginTop: 3 }}>{box({ flex: 1, height: 14, marginRight: 3 })}{box({ flex: 1, height: 14 })}</View></> : null}
      {kind === 'magazine' ? <>{box({ height: 34, borderRadius: 0 })}<View style={{ padding: 6 }}>{line(38, 0)}{line(24)}{box({ height: 20, marginTop: 5 })}</View></> : null}
      {kind === 'gallery' ? <>{line(34, 0)}{line(22)}<View style={{ flexDirection: 'row', marginTop: 5, marginRight: -12 }}>{box({ width: 42, height: 26, marginRight: 3 })}{box({ width: 20, height: 26 })}</View>
        <View style={{ flexDirection: 'row', marginTop: 4 }}>{box({ flex: 1, height: 12, marginRight: 3 })}{box({ flex: 1, height: 12, marginRight: 3 })}{box({ flex: 1, height: 12 })}</View></> : null}
    </View>
  );
}

function noteOf(p, i) {
  const label = { reading: 'Reading…', saving: 'Saving…', tidying: 'Tidying…', failed: 'Not added' };
  if (p.state !== 'saved') return p.note || label[p.state] || '';
  return (i === 0 ? 'Cover · ' : '') + (p.kind && KIND_LABEL[p.kind] ? KIND_LABEL[p.kind] + ' · ' : '')
    + (p.edited ? (p.useEdited ? 'Tidied' : p.verdict === 'review' ? 'Tidied — please compare' : 'Using the original') : (p.note || 'Original'));
}

export default function EditorScreen({ S, setS, listingId, startWith, onLeave, onPaywall }) {
  const ins = useSafeAreaInsets(), win = useWindowDimensions();
  const [, redraw] = useReducer((x) => x + 1, 0);
  const L = useRef({ id: null, deal: 'sale', status: 'draft', active: true, url: '' });   // the listing as the server knows it
  const P = useRef([]);                                                                  // its photos, in order
  const busy = useRef(0);                                                                // photos being added right now
  const alive = useRef(true), keySeq = useRef(0);
  const [f, setF] = useState(EMPTY), fRef = useRef(EMPTY);
  const [loading, setLoading] = useState(!!listingId), [loadErr, setLoadErr] = useState('');
  const [details, setDetails] = useState(!!listingId);
  const [status, setStatus] = useState({ text: '', tone: undefined }), statusTimer = useRef(null);
  const [photoNote, setPhotoNote] = useState(''), [say, setSay] = useState(IDLE_SAY), [writeNote, setWriteNote] = useState('');
  const [asks, setAsks] = useState([]);
  const [opt, setOpt] = useState({ tidy: true, cars: false, level: 2 });
  const [working, setWorking] = useState('');             // 'save' | 'publish' | 'fill' | 'write' | 'sort' | 'preview'
  const [mic, setMic] = useState({ on: false, target: 'notes', busy: false });
  const [sheet, setSheet] = useState(null);               // 'add' | 'type' | { photo: key }
  const [conf, ask] = useState(null), [copied, setCopied] = useState(false);
  const scroller = useRef(null), detailsY = useRef(0);
  const recorder = useAudioRecorder(VOICE), recTimer = useRef(null), recStart = useRef(0), recDrop = useRef(false);

  const set = (k, v) => { const n = { ...fRef.current, [k]: v }; fRef.current = n; setF(n); };      // the ref is always the latest: other steps read it right after
  const fields = () => ({ deal: L.current.deal, ...fRef.current });
  const say2 = (text, tone, keep) => { setStatus({ text, tone }); clearTimeout(statusTimer.current); if (text && !keep) statusTimer.current = setTimeout(() => alive.current && setStatus({ text: '' }), 4000); };
  const left = Math.max(0, S.limits.edits - S.usage.edits), free = S.user.plan === 'free', canTidy = !free || left > 0;
  const live = L.current.status === 'published', activeOn = L.current.active !== false;

  // ---------- open ----------
  useEffect(() => {
    alive.current = true;
    (async () => {
      if (listingId) {
        const r = await call('/listings/' + listingId);
        if (!alive.current) return;
        if (!r.ok) { setLoadErr(r.error || 'Could not open the listing.'); setLoading(false); return; }
        L.current = r.listing; P.current = r.photos.map((p) => ({ ...p, key: p.id, state: 'saved' }));
        const n = { ...EMPTY }; for (const k of FIELDS) n[k] = r.listing[k] || (k === 'ptype' ? 'Single-family home' : '');
        if (n.title === 'New listing' && r.listing.status === 'draft') n.title = '';      // the server's stand-in name for a listing that has no title yet
        fRef.current = n; setF(n); setLoading(false);
      } else if (startWith) setSheet('add');        // a new listing starts with the photos
    })();
    return () => { alive.current = false; clearInterval(recTimer.current); clearTimeout(statusTimer.current); };
  }, []);

  // The phone's Back button: leave the listing (it is saved on the way out).
  useEffect(() => { const h = BackHandler.addEventListener('hardwareBackPress', () => { leave(); return true; }); return () => h.remove(); });

  // ---------- save ----------
  async function ensureListing() {
    if (L.current.id) return true;
    const r = await call('/listings', { method: 'POST', json: fields() });
    if (r.code === 'paywall') { onPaywall(r.price); return false; }
    if (!r.ok) { say2(r.error || 'Could not create the listing.', 'bad', true); return false; }
    L.current = { ...L.current, id: r.id, url: r.url };
    setS((s) => ({ ...s, usage: { ...s.usage, listings: s.usage.listings + 1 } })); redraw();
    return true;
  }
  async function save(to, quiet) {
    if (busy.current) { say2('Wait for the photos to finish first.'); return false; }
    if (!(await ensureListing())) return false;
    const b = fields(); if (to) b.status = to;
    if (L.current.look) b.look = L.current.look;
    b.order = P.current.filter((p) => p.id).map((p) => p.id);
    const r = await call('/listings/' + L.current.id, { method: 'PUT', json: b });
    if (!r.ok) { say2(r.error || 'Could not save.', 'bad', true); if (to === 'published') setDetails(true); return false; }
    if (to) L.current.status = to;
    if (r.url) L.current.url = r.url;
    redraw(); if (!quiet) say2('Saved.', 'ok');
    return true;
  }
  const doSave = async () => { setWorking('save'); await save(live ? undefined : 'draft'); setWorking(''); };
  const doPublish = async () => { setWorking('publish'); if (await save('published')) { say2('Published. Send the link to your client.', 'ok', true); setTimeout(() => scroller.current && scroller.current.scrollToEnd({ animated: true }), 250); } setWorking(''); };
  async function leave() {
    if (sheet || conf) { setSheet(null); ask(null); return; }
    if (busy.current) return say2('Wait for the photos to finish first.');
    if (mic.on) { recDrop.current = true; stopTalking(); }
    const x = fRef.current;
    if (L.current.id || x.title.trim() || x.location.trim() || x.notes.trim()) { setWorking('save'); await save(undefined, true); }
    onLeave();
  }
  const setActive = async (on) => {
    L.current.active = on; redraw();
    const r = await call('/listings/' + L.current.id, { method: 'PUT', json: { active: on } });
    if (!r.ok) { L.current.active = !on; redraw(); return say2(r.error || 'Could not change it. Try again.', 'bad', true); }
    say2(on ? 'Shown as available again.' : 'Now shown as no longer available.', 'ok');
  };
  const remove = () => ask({
    title: 'Delete this listing?',
    text: 'Its page and photos are deleted for good. This cannot be undone. Requests you already received stay in your list, and the listing still counts toward your free listings.',
    yes: 'Delete listing',
    fn: async () => { const r = await call('/listings/' + L.current.id, { method: 'DELETE' }); if (r.ok) onLeave('The listing was deleted.'); else say2(r.error || 'Could not delete the listing.', 'bad', true); },
  });
  async function preview() {
    if (!(await save(live ? undefined : 'draft', true))) return;
    if (live) return Linking.openURL(abs(L.current.url)).catch(() => {});
    setWorking('preview');
    const r = await call(`/listings/${L.current.id}/preview`, { method: 'POST' }); setWorking('');
    if (r.ok) Linking.openURL(abs(r.url)).catch(() => {}); else say2(r.error || 'Could not open the preview.', 'bad');
  }
  // The look of the public page: one of three layouts, light or dark. Saved at once when the listing already exists.
  const lookNow = String(L.current.look || 'classic'), lookKind = lookNow.split('-')[0], lookDark = lookNow.endsWith('-dark');
  const setLook = async (kind, dark) => {
    const v = kind + (dark ? '-dark' : ''); L.current.look = v; redraw();
    if (!L.current.id) return;
    const r = await call('/listings/' + L.current.id, { method: 'PUT', json: { look: v } });
    if (!r.ok) say2(r.error || 'Could not change the look. Try again.', 'bad');
  };
  const copyLink = async () => { await Clipboard.setStringAsync(abs(L.current.url)); setCopied(true); setTimeout(() => alive.current && setCopied(false), 1500); };

  // ---------- your words: typed or spoken ----------
  function applyFields(x) {
    x = x || {}; let n = 0; const next = { ...fRef.current };
    for (const k of FIELDS) if (k !== 'notes' && x[k]) { next[k] = String(x[k]); n++; }
    fRef.current = next; setF(next);
    if (x.deal === 'sale' || x.deal === 'rent') { L.current.deal = x.deal; redraw(); }
    if (n) { setDetails(true); setTimeout(() => scroller.current && scroller.current.scrollTo({ y: detailsY.current - 8, animated: true }), 300); }
    return n;
  }
  async function fill() {
    setWorking('fill'); setSay('Writing your listing…');
    const r = await call('/draft', { method: 'POST', json: { text: fRef.current.notes, current: fields() }, timeout: 60000 }); setWorking('');
    if (!r.ok) return setSay(r.error || 'Could not write the listing now. Try again in a minute.');
    setAsks(Array.isArray(r.ask) ? r.ask : []);
    setSay(applyFields(r.fields) ? 'Done. Check the details below.' : 'Add a little more about the place and try again.');
  }
  async function write() {
    const b = fields();
    if (!b.location && !b.features && !b.beds) return setWriteNote('Add a few details first, or describe the place in step 2.');
    setWorking('write'); setWriteNote('Writing…');
    const r = await call('/describe', { method: 'POST', json: b, timeout: 60000 }); setWorking('');
    if (!r.ok) return setWriteNote(r.error || 'Could not write it now. Try again in a minute.');
    set('description', r.description); setWriteNote('Draft ready — edit it as you like.');
  }
  const tell = (target, text) => (target === 'notes' ? setSay(text) : setWriteNote(text));
  async function talk(target) {
    if (mic.busy) return;
    if (mic.on) return stopTalking();
    const perm = await requestRecordingPermissionsAsync();
    if (!perm.granted) return tell(target, 'Microphone access was not given — type instead. You can allow it in the phone settings.');
    try {
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync(); recorder.record();
    } catch { return tell(target, 'The microphone is not available right now — type instead.'); }
    recStart.current = Date.now(); recDrop.current = false; setMic({ on: true, target, busy: false });
    const tick = () => { const sec = Math.floor((Date.now() - recStart.current) / 1000); tell(target, `Listening… ${sec}s — tap to finish`); if (sec >= MAX_TALK) stopTalking(target); };
    tick(); recTimer.current = setInterval(tick, 500);
  }
  async function stopTalking(t) {
    const target = t || mic.target;
    clearInterval(recTimer.current);
    const short = Date.now() - recStart.current < 1200;
    setMic({ on: false, target, busy: true });
    try { await recorder.stop(); } catch { /* nothing recorded */ }
    setAudioModeAsync({ allowsRecording: false }).catch(() => {});
    const uri = recorder.uri;
    if (recDrop.current || !alive.current) { setMic({ on: false, target, busy: false }); return; }
    if (short || !uri) { setMic({ on: false, target, busy: false }); return tell(target, 'That was too short — tap and talk again.'); }
    const notes = target === 'notes';
    tell(target, notes ? 'Writing your listing…' : 'Writing down your words…');
    const r = await send('/voice', notes ? { current: JSON.stringify(fields()), notes: fRef.current.notes } : { mode: 'dictate' },
      { field: 'audio', uri, name: Platform.OS === 'web' ? 'voice.webm' : 'voice.m4a', type: Platform.OS === 'web' ? 'audio/webm' : 'audio/mp4' }, { timeout: 90000, minBytes: 2000 });
    if (!alive.current) return;
    setMic({ on: false, target, busy: false });
    if (!r.ok) return tell(target, r.tiny ? 'That was too short — tap and talk again.' : r.error || 'Could not hear that. Tap and talk again, or type.');
    const add = (k, text, sep) => { const v = (fRef.current[k] || '').trim(); set(k, v ? v + sep + text : text); };
    if (!notes) { add('description', r.transcript, ' '); return setWriteNote('Added. Edit it as you like.'); }
    add('notes', r.transcript, '\n'); setAsks(Array.isArray(r.ask) ? r.ask : []);
    setSay(applyFields(r.fields) ? 'Done. Check the details below.' : 'Your words are written down. Tap “Fill in the listing” to try again.');
  }

  // ---------- photos ----------
  const order = () => call('/listings/' + L.current.id, { method: 'PUT', json: { order: P.current.filter((x) => x.id).map((x) => x.id) } });
  async function prepare(a) {
    const w = a.width || 0, h = a.height || 0; let ctx = ImageManipulator.manipulate(a.uri);
    if (Math.max(w, h) > LONG_EDGE) ctx = ctx.resize(w >= h ? { width: LONG_EDGE } : { height: LONG_EDGE });
    const img = await ctx.renderAsync();
    return img.saveAsync({ format: SaveFormat.JPEG, compress: 0.9 });
  }
  // One AI tidy-up of a stored photo. Answers false when tidying should stop for the rest of the batch.
  async function tidyOne(p) {
    p.state = 'tidying'; p.note = ''; redraw();
    const r = await call(`/photos/${p.id}/tidy`, { method: 'POST', json: { cars: opt.cars, level: opt.level }, timeout: 180000 });
    p.state = 'saved';
    if (r.usage) setS((s) => ({ ...s, usage: { ...s.usage, edits: r.usage.edits } }));
    if (!r.ok) {
      const stop = ['quota', 'limit', 'busy', 'not_ready'].includes(r.code);
      p.note = 'Original (' + (r.code === 'quota' ? 'free tidy-ups used' : r.code === 'limit' || r.code === 'busy' ? 'daily limit reached' : r.code === 'tries' ? 'tidied three times already' : r.offline ? 'connection lost while tidying' : 'tidy-up failed') + ')';
      redraw(); return !stop;
    }
    Object.assign(p, r.photo);
    if (r.rejected) p.note = p.edited ? '' : 'Your original. The AI version changed the room, so it was not used';
    redraw(); return true;
  }
  async function addOne(a, ctl) {
    const p = { key: 'n' + (++keySeq.current), state: 'reading', localUri: a.uri }; P.current.push(p); redraw();
    let out;
    try { out = await prepare(a); p.localUri = out.uri; }
    catch { p.state = 'failed'; p.note = 'This file is not a photo we can read.'; redraw(); return; }
    p.state = 'saving'; redraw();
    const r = await send('/listings/' + L.current.id + '/photos', { meta: JSON.stringify({ w: out.width, h: out.height }) }, { field: 'original', uri: out.uri, name: 'o.jpg', type: 'image/jpeg' });
    if (!r.ok) { p.state = 'failed'; p.note = r.error || 'Could not save this photo.'; redraw(); return; }
    Object.assign(p, r.photo, { state: 'saved' }); redraw();
    if (ctl.tidy && !(await tidyOne(p))) ctl.tidy = false;
  }
  async function addPhotos(from) {
    setSheet(null);
    const room = S.limits.photos - P.current.filter((p) => p.state !== 'failed').length;
    if (room <= 0) return setPhotoNote(`This listing already has ${S.limits.photos} photos.`);
    let res;
    try {
      if (from === 'camera') {
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) return setPhotoNote('Camera access was not given. You can allow it in the phone settings, or choose photos from the gallery.');
        res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
      } else res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: room, orderedSelection: true, quality: 1 });
    } catch { return setPhotoNote('Could not open the photos. Try again.'); }
    if (!res || res.canceled || !res.assets || !res.assets.length) return;
    if (!(await ensureListing())) return;
    const had = P.current.filter((p) => p.id).length, first = had === 0, todo = res.assets.slice(0, room), ctl = { tidy: opt.tidy && canTidy };
    let i = 0, done = 0; busy.current += todo.length; setPhotoNote(`Adding ${todo.length} photo${todo.length === 1 ? '' : 's'}…`); redraw();
    const worker = async () => { while (i < todo.length) { const a = todo[i++]; await addOne(a, ctl); done++; busy.current--; if (alive.current) setPhotoNote(done < todo.length ? `Adding photos… ${done} of ${todo.length}` : ''); } };
    await Promise.all([worker(), worker()]);
    await order();
    if (!alive.current) return;
    const added = P.current.filter((x) => x.id).length, lost = todo.length - (added - had);
    setPhotoNote(added === had ? 'No photos were added. Tap a red photo to see why, then try again.' : lost > 0 ? `${lost} photo${lost === 1 ? ' was' : 's were'} not added.`
      : res.assets.length > room ? `Added ${todo.length}. A listing holds up to ${S.limits.photos} photos.` : 'Photos added.'); redraw();
    if (first && P.current.filter((x) => x.id).length >= 3) await sortPhotos(true);
  }
  async function sortPhotos(quiet) {
    if (busy.current || !L.current.id) return;
    const before = photoNote; setWorking('sort'); setPhotoNote('Putting the photos in order…');
    const r = await call('/listings/' + L.current.id + '/sort', { method: 'POST', timeout: 90000 }); setWorking('');
    if (!r.ok) return setPhotoNote(quiet ? before : (r.error || 'Could not sort the photos now.'));
    const rank = new Map(r.order.map((id, i) => [id, i]));
    P.current.sort((a, b) => (rank.has(a.id) ? rank.get(a.id) : 999) - (rank.has(b.id) ? rank.get(b.id) : 999));
    for (const p of P.current) if (p.id && r.kinds[p.id]) p.kind = r.kinds[p.id];
    setPhotoNote('Photos sorted: outside first, then the rooms.'); redraw();
  }
  async function photoAct(a, p) {
    const list = P.current, i = list.indexOf(p); if (i < 0) return;
    if (a === 'drop') { list.splice(i, 1); return redraw(); }
    if (a === 'cover') { list.splice(i, 1); list.unshift(p); redraw(); setSheet(null); return order(); }
    if (a === 'left' || a === 'right') { const j = a === 'left' ? i - 1 : i + 1; if (j < 0 || j >= list.length) return; [list[i], list[j]] = [list[j], list[i]]; redraw(); return order(); }
    if (a === 'use') { p.useEdited = !p.useEdited; redraw(); return call('/listings/' + L.current.id, { method: 'PUT', json: { use: { [p.id]: p.useEdited } } }); }
    if (a === 'tidy') { setSheet(null); busy.current++; await tidyOne(p); busy.current--; return redraw(); }
    if (a === 'del') { list.splice(i, 1); redraw(); setSheet(null); return call('/photos/' + p.id, { method: 'DELETE' }); }
  }

  // ---------- draw ----------
  if (loading || loadErr) return (
    <View style={{ flex: 1, backgroundColor: C.bg, paddingTop: ins.top + 60, paddingHorizontal: 24, alignItems: 'center' }}>
      {loadErr ? <><Note text={loadErr} tone="bad" center /><Btn title="Back to listings" kind="plain" style={{ marginTop: 16, alignSelf: 'stretch' }} onPress={() => onLeave()} /></> : <ActivityIndicator color={C.dim} />}
    </View>
  );
  const photos = P.current, saved = photos.filter((p) => p.state === 'saved'), room = photos.filter((p) => p.state !== 'failed').length < S.limits.photos;
  const sp = sheet && sheet.photo ? photos.find((p) => p.key === sheet.photo) : null, spi = sp ? photos.indexOf(sp) : -1;
  const tileW = Math.floor((Math.min(win.width, 560 + 32) - 64 - 16) / 3);       // three in a row inside the card

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <View style={[st.head, { paddingTop: ins.top + 6 }]}>
        <Pressable onPress={leave} hitSlop={8} style={st.back} accessibilityRole="button" accessibilityLabel="Back to listings"><I.Back size={22} color={C.text} /><Text style={[F.body, { marginLeft: 2 }]}>Listings</Text></Pressable>
        <Text style={[F.btn, st.headT]} numberOfLines={1} accessibilityRole="header">{f.title.trim() || 'New listing'}</Text>
        {L.current.id ? <Pressable onPress={preview} hitSlop={8} style={st.prev} accessibilityRole="button" accessibilityLabel="Preview the page">
          {working === 'preview' ? <ActivityIndicator color={C.dim} /> : <Text style={[F.btn, { color: C.greenDark }]}>Preview</Text>}</Pressable> : null}
      </View>

      <ScrollView ref={scroller} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 24 }}>
        <View style={COL}>
        {/* 1. photos */}
        <Card>
          <Step n="1" title="Photos" right={photos.length ? <Text style={F.small}>{photos.length} of {S.limits.photos}</Text> : null} />
          {photos.length === 0 ? (
            <Pressable onPress={() => setSheet('add')} style={({ pressed }) => [st.addBig, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel="Take or choose photos">
              <I.Camera size={40} color={C.green} w={1.6} />
              <Text style={[F.btn, { marginTop: 8, color: C.text }]}>Take or choose photos</Text>
              <Text style={F.small}>Up to {S.limits.photos} per listing</Text>
            </Pressable>
          ) : (
            <View style={st.grid}>
              {photos.map((p, i) => {
                const src = p.state === 'saved' ? abs(p.useEdited && p.edited ? p.edited : p.original) : p.localUri, work = ['reading', 'saving', 'tidying'].includes(p.state), note = noteOf(p, i);
                return (
                  <Pressable key={p.key} disabled={work} onPress={() => (p.state === 'failed' ? photoAct('drop', p) : setSheet({ photo: p.key }))} style={[st.tile, { width: tileW, height: tileW }]} accessibilityRole="button" accessibilityLabel={`Photo ${i + 1}: ${note}`}>
                    {src ? <Image source={{ uri: src }} style={{ width: tileW, height: tileW }} resizeMode="cover" /> : null}
                    {i === 0 && p.state === 'saved' ? <Chip text="Cover" tone="dark" style={st.tl} /> : null}
                    {p.state === 'saved' && p.edited ? <Chip text={p.useEdited ? 'Tidied' : p.verdict === 'review' ? 'Compare' : 'Original'} tone={p.useEdited ? 'live' : p.verdict === 'review' ? 'warn' : 'plain'} style={st.bl} /> : null}
                    {work ? <View style={st.over}><ActivityIndicator color={C.white} /><Text style={st.overT}>{note}</Text></View> : null}
                    {p.state === 'failed' ? <View style={[st.over, { backgroundColor: 'rgba(215,0,21,0.82)' }]}><Text style={st.overT} numberOfLines={3}>{note}</Text><Text style={[st.overT, { fontWeight: '400' }]}>Tap to dismiss</Text></View> : null}
                  </Pressable>
                );
              })}
              {room ? <Pressable onPress={() => setSheet('add')} style={({ pressed }) => [st.tile, st.addTile, { width: tileW, height: tileW }, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel="Add photos"><I.Plus size={26} color={C.dim} /><Text style={F.small}>Add</Text></Pressable> : null}
            </View>
          )}
          {photoNote || saved.length ? <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 10 }}>
            <Text style={[F.small, { flex: 1 }]} accessibilityLiveRegion="polite">{photoNote || 'Tap a photo to move, tidy or remove it.'}</Text>
            {saved.length >= 2 ? <Btn small kind="plain" title="Sort" icon={(c) => <I.Sort size={18} color={c} />} busy={working === 'sort'} disabled={!!busy.current} onPress={() => sortPhotos(false)} label="Sort the photos automatically" /> : null}
          </View> : null}
          <View style={{ marginTop: 6 }}>
            <SwitchRow title="Improve new photos with AI" sub={`You choose how far. Every improved photo is labelled and keeps its original.${free ? ` ${left} of ${S.limits.edits} free left.` : ''}`} value={opt.tidy && canTidy} disabled={!canTidy} onValueChange={(v) => setOpt((o) => ({ ...o, tidy: v }))} last={!(opt.tidy && canTidy)} />
            {opt.tidy && canTidy ? <>
              <SwitchRow title="Remove cars and bins out front" value={opt.cars} onValueChange={(v) => setOpt((o) => ({ ...o, cars: v }))} />
              <View style={{ paddingVertical: 10 }}>
                <Segmented options={[{ value: 1, label: '1 · Basic' }, { value: 2, label: '2 · Clean' }, { value: 3, label: '3 · Best look' }]} value={opt.level} onChange={(v) => setOpt((o) => ({ ...o, level: v }))} />
                <Text style={[F.small, { marginTop: 6 }]}>{LEVEL_TEXT[opt.level]}</Text>
              </View>
            </> : null}
          </View>
        </Card>

        {/* 2. words */}
        <Card>
          <Step n="2" title="Describe it" />
          <View style={st.comp}>
            <TextInput value={f.notes} onChangeText={(t) => set('notes', t)} multiline maxLength={3000} textAlignVertical="top" placeholderTextColor={C.faint}
              placeholder="Sale or rent, bedrooms, size, where it is, the price, what is good about it." accessibilityLabel="Describe the place in your own words" style={[F.body, { minHeight: 104, padding: 0 }]} />
            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
              <Text style={[F.small, { flex: 1, paddingRight: 10 }]} accessibilityLiveRegion="polite">{say}</Text>
              <Pressable onPress={() => talk('notes')} disabled={mic.busy || (mic.on && mic.target !== 'notes')} accessibilityRole="button" accessibilityLabel={mic.on && mic.target === 'notes' ? 'Stop' : 'Start talking'}
                style={({ pressed }) => [st.mic, mic.on && mic.target === 'notes' && { backgroundColor: C.red }, (pressed || (mic.on && mic.target !== 'notes')) && { opacity: 0.6 }]}>
                {mic.busy && mic.target === 'notes' ? <ActivityIndicator color={C.white} /> : mic.on && mic.target === 'notes' ? <I.Stop size={24} /> : <I.Mic size={26} color={C.white} />}
              </Pressable>
            </View>
          </View>
          <Btn title="Fill in the listing" icon={(c) => <I.Sparkle size={20} color={c} />} style={{ marginTop: 12 }} disabled={f.notes.trim().length < 10 || mic.on || mic.busy} busy={working === 'fill'} onPress={fill} />
          {asks.length ? <View style={st.asks}><Text style={[F.small, { color: C.amber }]}>Buyers will ask about: <Text style={{ fontWeight: '700' }}>{asks.join(' · ')}</Text>. Add it to your words or to the details.</Text></View> : null}
        </Card>

        {/* details */}
        <View onLayout={(e) => { detailsY.current = e.nativeEvent.layout.y; }}>
        <Card style={{ paddingVertical: 4 }}>
          <Pressable onPress={() => setDetails(!details)} style={st.detHead} accessibilityRole="button" accessibilityState={{ expanded: details }}>
            <Text style={[F.h2, { flex: 1 }]}>Details</Text><Text style={[F.small, { marginRight: 6 }]}>Check or type by hand</Text>
            <View style={details ? { transform: [{ rotate: '90deg' }] } : null}><I.Chevron size={18} color={C.dim} /></View>
          </Pressable>
          {details ? <View style={{ paddingBottom: 12 }}>
            <Segmented options={[{ value: 'sale', label: 'For sale' }, { value: 'rent', label: 'For rent' }]} value={L.current.deal || 'sale'} onChange={(d) => { L.current.deal = d; redraw(); }} />
            <Field label="Title" value={f.title} onChangeText={(t) => set('title', t.replace(/\s*\n+\s*/g, ' '))} placeholder="Sunny 3-bedroom near the park" maxLength={120} autoCapitalize="sentences" multiline minHeight={28} />
            <Field label="Neighborhood, city, state" value={f.location} onChangeText={(t) => set('location', t)} placeholder="Maple Grove, Austin TX" maxLength={160} autoCapitalize="words" />
            <Pressable onPress={() => setSheet('type')} style={st.pick} accessibilityRole="button" accessibilityLabel={`Property type: ${f.ptype}`}>
              <View style={{ flex: 1 }}><Text style={F.label}>Property type</Text><Text style={[F.body, { paddingVertical: 6 }]}>{f.ptype}</Text></View><I.Down size={18} color={C.dim} />
            </Pressable>
            <View style={{ flexDirection: 'row' }}>
              <View style={{ flex: 1, marginRight: 14 }}><Field label={L.current.deal === 'rent' ? 'Rent per month' : 'Price'} value={f.price} onChangeText={(t) => set('price', t)} placeholder={L.current.deal === 'rent' ? '$2,400' : '$485,000'} maxLength={40} /></View>
              <View style={{ flex: 1 }}><Field label="Size, sqft" value={f.sqft} onChangeText={(t) => set('sqft', t)} keyboardType="numeric" maxLength={12} /></View>
            </View>
            <View style={{ flexDirection: 'row' }}>
              <View style={{ flex: 1, marginRight: 14 }}><Field label="Beds" value={f.beds} onChangeText={(t) => set('beds', t)} keyboardType="decimal-pad" maxLength={8} /></View>
              <View style={{ flex: 1 }}><Field label="Baths" value={f.baths} onChangeText={(t) => set('baths', t)} keyboardType="decimal-pad" maxLength={8} /></View>
            </View>
            <Field label="Key features, comma separated" value={f.features} onChangeText={(t) => set('features', t)} placeholder="renovated kitchen, oak floors, deck" maxLength={600} multiline minHeight={48} autoCapitalize="none" />
            <Field label="Description" value={f.description} onChangeText={(t) => set('description', t)} placeholder="Filled in from your words. You can also type or dictate here." maxLength={3000} multiline minHeight={150} last />
            <View style={{ flexDirection: 'row', marginTop: 10 }}>
              <Btn small kind="plain" title="Write it for me" style={{ flex: 1, marginRight: 8 }} busy={working === 'write'} disabled={mic.on || mic.busy} onPress={write} />
              <Btn small kind={mic.on && mic.target === 'desc' ? 'red' : 'plain'} title={mic.on && mic.target === 'desc' ? 'Stop' : 'Dictate'} style={{ flex: 1 }} busy={mic.busy && mic.target === 'desc'} disabled={mic.on && mic.target !== 'desc'}
                icon={(c) => (mic.on && mic.target === 'desc' ? <I.Stop size={18} color={c} /> : <I.Mic size={18} color={c} />)} onPress={() => talk('desc')} />
            </View>
            <Note text={writeNote} style={{ marginTop: 8 }} />
          </View> : null}
        </Card>
        </View>

        {/* 3. share */}
        <Card>
          <Step n="3" title="Share" />
          <Pressable onPress={() => setSheet('look')} style={st.lookRow} accessibilityRole="button" accessibilityLabel={`Page look: ${LOOK_NAMES[lookKind] || 'Classic'}, ${lookDark ? 'dark' : 'light'}`}>
            <LookThumb kind={LOOK_NAMES[lookKind] ? lookKind : 'classic'} dark={lookDark} />
            <View style={{ flex: 1, marginLeft: 12 }}><Text style={F.label}>Page look</Text><Text style={[F.body, { fontWeight: '600' }]}>{LOOK_NAMES[lookKind] || 'Classic'} · {lookDark ? 'Dark' : 'Light'}</Text><Text style={F.small}>Tap to choose one of six</Text></View>
            <I.Chevron size={18} color={C.dim} />
          </Pressable>
          {!live ? <Text style={F.dim}>Publish and you get a page with a link to send to your client.</Text> : <>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}><View style={[st.dot, !activeOn && { backgroundColor: C.faint }]} /><Text style={[F.body, { fontWeight: '600' }]}>{activeOn ? 'Your page is live' : 'Shown as no longer available'}</Text></View>
            <View style={st.link}>
              <Text style={[F.dim, { flex: 1, color: C.text }]} numberOfLines={1} ellipsizeMode="middle">{abs(L.current.url).replace(/^https:\/\//, '')}</Text>
              <Btn small kind="plain" title={copied ? 'Copied' : 'Copy'} icon={(c) => (copied ? <I.Check size={18} color={c} /> : <I.Copy size={18} color={c} />)} onPress={copyLink} style={{ marginLeft: 8 }} label="Copy the link" />
            </View>
            <SwitchRow title="Active" sub={activeOn ? 'Clients see it as available.' : 'The link still opens, with a “No longer available” note.'} value={activeOn} onValueChange={setActive} last />
          </>}
        </Card>

        {L.current.id ? <Btn title="Delete listing" kind="danger" small icon={(c) => <I.Trash size={18} color={c} />} onPress={remove} /> : null}
        </View>
      </ScrollView>

      <View style={[st.bar, { paddingBottom: Math.max(ins.bottom, 12) + 4 }]}>
        <View style={COL}>
        {status.text ? <Note text={status.text} tone={status.tone} center style={{ marginBottom: 8 }} /> : null}
        <View style={{ flexDirection: 'row' }}>
          <Btn title={live ? 'Save' : 'Save draft'} kind="plain" style={{ flex: live ? 0.6 : 1, marginRight: 10 }} busy={working === 'save'} disabled={!!working && working !== 'save'} onPress={doSave} />
          {live ? <Btn title="Send to a client" kind="green" style={{ flex: 1 }} icon={(c) => <I.Share size={20} color={c} />} onPress={() => shareListing(f.title, L.current.url)} />
            : <Btn title="Publish" style={{ flex: 1 }} busy={working === 'publish'} disabled={!!working && working !== 'publish'} onPress={doPublish} />}
        </View>
        </View>
      </View>

      {/* sheets */}
      <Sheet visible={sheet === 'add'} onClose={() => setSheet(null)}>
        <Text style={[F.h2, { textAlign: 'center', marginBottom: 14 }]}>Add photos</Text>
        <Btn title="Take a photo" icon={(c) => <I.Camera size={22} color={c} />} onPress={() => addPhotos('camera')} />
        <Btn title="Choose from the gallery" kind="plain" icon={(c) => <I.Photos size={22} color={c} />} style={{ marginTop: 10 }} onPress={() => addPhotos('library')} />
        <Btn title="Cancel" kind="ghost" style={{ marginTop: 4 }} onPress={() => setSheet(null)} />
      </Sheet>

      <Sheet visible={sheet === 'type'} onClose={() => setSheet(null)}>
        <Text style={[F.h2, { textAlign: 'center', marginBottom: 8 }]}>Property type</Text>
        {PTYPES.map((t) => (
          <Pressable key={t} onPress={() => { set('ptype', t); setSheet(null); }} style={st.opt} accessibilityRole="button" accessibilityState={{ selected: f.ptype === t }}>
            <Text style={[F.body, { flex: 1 }]}>{t}</Text>{f.ptype === t ? <I.Check size={20} color={C.green} /> : null}
          </Pressable>
        ))}
      </Sheet>

      <Sheet visible={sheet === 'look'} onClose={() => setSheet(null)} title="Page look">
        <Segmented options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }]} value={lookDark ? 'dark' : 'light'} onChange={(v) => setLook(LOOK_NAMES[lookKind] ? lookKind : 'classic', v === 'dark')} />
        {Object.keys(LOOK_NAMES).map((k) => (
          <Pressable key={k} onPress={() => setLook(k, lookDark)} style={[st.lookOpt, lookKind === k && { borderColor: C.green, backgroundColor: C.greenSoft }]} accessibilityRole="button" accessibilityState={{ selected: lookKind === k }} accessibilityLabel={`${LOOK_NAMES[k]}: ${LOOK_HINT[k]}`}>
            <LookThumb kind={k} dark={lookDark} />
            <View style={{ flex: 1, marginLeft: 14 }}><Text style={[F.body, { fontWeight: '700' }]}>{LOOK_NAMES[k]}</Text><Text style={F.small}>{LOOK_HINT[k]}</Text></View>
            {lookKind === k ? <I.Check size={22} color={C.green} /> : null}
          </Pressable>
        ))}
        {L.current.id ? <Btn title="See the page" kind="plain" style={{ marginTop: 6 }} busy={working === 'preview'} onPress={preview} /> : <Text style={[F.small, { textAlign: 'center', marginTop: 8 }]}>You will see it on the page once the listing is saved.</Text>}
      </Sheet>

      <Sheet visible={!!sp} onClose={() => setSheet(null)}>
        {sp ? <>
          <Image source={{ uri: abs(sp.useEdited && sp.edited ? sp.edited : sp.original) }} style={[st.big, sp.w && sp.h ? { aspectRatio: Math.max(0.7, Math.min(1.9, sp.w / sp.h)) } : null]} resizeMode="cover" />
          <Text style={[F.dim, { textAlign: 'center', marginTop: 8, marginBottom: 6 }]}>{noteOf(sp, spi)}</Text>
          {sp.edited ? <Btn title={sp.useEdited ? 'Use the original' : 'Use the tidied photo'} kind="plain" style={st.act} onPress={() => photoAct('use', sp)} /> : null}
          {sp.triesLeft > 0 && canTidy ? <Btn title={sp.edited ? `Tidy again — free (${sp.triesLeft} left)` : 'Tidy with AI'} kind="plain" icon={(c) => <I.Sparkle size={20} color={c} />} style={st.act} onPress={() => photoAct('tidy', sp)} /> : null}
          {spi > 0 ? <Btn title="Make it the cover" kind="plain" style={st.act} onPress={() => photoAct('cover', sp)} /> : null}
          <View style={{ flexDirection: 'row' }}>
            {spi > 0 ? <Btn title="Move earlier" kind="plain" style={[st.act, { flex: 1, marginRight: spi < photos.length - 1 ? 8 : 0 }]} onPress={() => photoAct('left', sp)} /> : null}
            {spi < photos.length - 1 ? <Btn title="Move later" kind="plain" style={[st.act, { flex: 1 }]} onPress={() => photoAct('right', sp)} /> : null}
          </View>
          <Btn title="Remove photo" kind="danger" style={{ marginTop: 4 }} onPress={() => photoAct('del', sp)} />
        </> : null}
      </Sheet>

      <Confirm ask={conf} onClose={() => ask(null)} />
    </KeyboardAvoidingView>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12, paddingBottom: 8, minHeight: 52, backgroundColor: C.bg, borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: C.line },
  back: { position: 'absolute', left: 8, bottom: 6, flexDirection: 'row', alignItems: 'center', minHeight: 44, paddingRight: 8 },
  prev: { position: 'absolute', right: 14, bottom: 6, minHeight: 44, justifyContent: 'center' },
  headT: { color: C.text, maxWidth: '46%', textAlign: 'center' },
  addBig: { alignItems: 'center', justifyContent: 'center', paddingVertical: 26, borderRadius: 14, borderWidth: 1.5, borderColor: '#cfe9d9', borderStyle: 'dashed', backgroundColor: '#f6fbf8' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { borderRadius: R.tile, overflow: 'hidden', backgroundColor: '#e9e9ee' },
  addTile: { alignItems: 'center', justifyContent: 'center', borderWidth: 1.5, borderColor: '#d1d1d6', borderStyle: 'dashed', backgroundColor: 'transparent' },
  tl: { position: 'absolute', left: 5, top: 5 }, bl: { position: 'absolute', left: 5, bottom: 5 },
  over: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(17,17,20,0.55)', alignItems: 'center', justifyContent: 'center', padding: 6 },
  overT: { color: C.white, fontSize: 12, lineHeight: 15, fontWeight: '700', textAlign: 'center', marginTop: 4 },
  comp: { backgroundColor: C.bg, borderRadius: 14, padding: 12 },
  mic: { width: 56, height: 56, borderRadius: 28, backgroundColor: C.black, alignItems: 'center', justifyContent: 'center' },
  asks: { marginTop: 10, backgroundColor: C.amberSoft, borderRadius: 12, padding: 10 },
  detHead: { flexDirection: 'row', alignItems: 'center', minHeight: 52 },
  pick: { flexDirection: 'row', alignItems: 'center', borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: C.line, paddingTop: 10, paddingBottom: 4 },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: C.green, marginRight: 8 },
  link: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.bg, borderRadius: 12, paddingLeft: 12, paddingRight: 6, paddingVertical: 6, marginBottom: 4 },
  bar: { paddingHorizontal: 16, paddingTop: 10, backgroundColor: C.bg, borderTopWidth: StyleSheet.hairlineWidth * 2, borderTopColor: C.line },
  lookRow: { flexDirection: 'row', alignItems: 'center', paddingBottom: 14, marginBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: C.line },
  lookOpt: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 14, borderWidth: 2, borderColor: 'transparent', padding: 12, marginTop: 10 },
  opt: { flexDirection: 'row', alignItems: 'center', minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: C.line },
  big: { width: '100%', aspectRatio: 4 / 3, borderRadius: 14, backgroundColor: '#e9e9ee' },
  act: { marginTop: 8 },
});
