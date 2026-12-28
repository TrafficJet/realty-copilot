// Account: sign-in by a code from e-mail, the agent's details shown on listing pages, and deleting everything.
import React, { useEffect, useState } from 'react';
import { Image, Linking, Platform, Share as RNShare, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { C, F } from './theme';
import { BASE, APP_VERSION } from './config';
import { abs, call, fileBytes, send, saveToken, start, TROUBLE } from './api';
import { Btn, Card, Confirm, Field, Note, Sheet, SwitchRow } from './ui';

const REACH = [['whatsapp', 'WhatsApp number', '+1 512 555 0100', 'phone-pad'], ['telegram', 'Telegram', '@name', 'default'], ['instagram', 'Instagram', '@name', 'default'], ['facebook', 'Facebook', 'page name or link', 'default'], ['tiktok', 'TikTok', '@name', 'default']];
const PROFILE = [['name', 'Your name', 'name', 'words'], ['brokerage', 'Brokerage', undefined, 'words'], ['phone', 'Phone', 'tel', 'none'], ['email', 'E-mail', 'email', 'none'], ['license', 'License number', undefined, 'characters']];

// The server keeps a WhatsApp number as digits; in the form it reads better as a phone number.
const shown = (so) => { const o = { ...(so || {}) }; if (/^\d{7,15}$/.test(o.whatsapp || '')) o.whatsapp = '+' + o.whatsapp; return o; };

export default function AccountSheet({ visible, onClose, S, setS, onNotice }) {
  const [conf, ask] = useState(null), [taps, setTaps] = useState(0);
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [stage, setStage] = useState('email');
  const [si, setSi] = useState({ text: '', tone: undefined }), [busy, setBusy] = useState('');
  const [pf, setPf] = useState({}), [pfNote, setPfNote] = useState({ text: '', tone: undefined });
  const [fb, setFb] = useState(''), [fbMail, setFbMail] = useState(''), [fbNote, setFbNote] = useState({ text: '', tone: undefined });

  useEffect(() => {
    if (!visible) return;
    setPf({ name: S.user.name, brokerage: S.user.brokerage, phone: S.user.phone, email: S.user.email, license: S.user.license, website: S.user.website || '', mark: !!S.user.mark, socials: shown(S.user.socials) });
    setPfNote({ text: '' }); setSi({ text: '' }); setStage('email'); setCode(''); setFbNote({ text: '' });
  }, [visible]);

  const refresh = async () => { const r = await call('/me'); if (r.ok) setS(r); return r; };

  async function sendCode() {
    setBusy('send'); setSi({ text: '' });
    const r = await call('/login', { method: 'POST', json: { email: email.trim(), method: 'code' } });
    setBusy('');
    if (!r.ok) return setSi({ text: r.error || 'Could not send the code. Try again.', tone: 'bad' });
    setStage('code'); setCode('');
    setSi({ text: `We sent 6 digits to ${email.trim()}. Type them below. The code works for 20 minutes.` });
  }
  async function signIn() {
    setBusy('code');
    const r = await call('/login/code', { method: 'POST', json: { email: email.trim(), code } });
    if (!r.ok) { setBusy(''); return setSi({ text: r.error || 'That code did not work. Try again.', tone: 'bad' }); }
    const me = await refresh(); setBusy('');
    setSi({ text: 'You are signed in.', tone: 'ok' }); setStage('email');
    if (me.ok) onNotice(`You are signed in as ${me.user.signIn}.`);
  }
  async function signOut() {
    setBusy('out');
    await call('/logout', { method: 'POST' }); await saveToken(null);
    const r = await start(); setBusy('');
    if (r.ok) { setS(r); onNotice('You are signed out. Sign in again to see your listings.'); onClose(); }
    else setSi({ text: r.error || 'Could not sign out. Try again.', tone: 'bad' });
  }
  async function saveProfile() {
    setBusy('pf');
    const r = await call('/profile', { method: 'PUT', json: pf }); setBusy('');
    setPfNote(r.ok ? { text: 'Saved.', tone: 'ok' } : { text: r.error || 'Could not save.', tone: 'bad' });
    if (r.ok) {      // the server tidies names and links: show what it kept
      const me = await call('/me');
      if (me.ok) { setS(me); setPf((x) => ({ ...x, website: me.user.website || '', socials: shown(me.user.socials) })); }
    }
  }
  // A note to the people who build the app: what went wrong, where, and the last failed requests of this session.
  async function sendFeedback() {
    setBusy('fb'); setFbNote({ text: '' });
    const r = await call('/feedback', { method: 'POST', json: { text: fb.trim(), email: fbMail.trim() || S.user.signIn || S.user.email || '', where: `app/${Platform.OS} ${APP_VERSION}`, log: TROUBLE.slice(-3).join('; ') } });
    setBusy('');
    if (!r.ok) return setFbNote({ text: r.error || 'Could not send. Try again.', tone: 'bad' });
    setFb(''); setFbNote({ text: 'Sent. Thank you — we will look into it.', tone: 'ok' });
  }
  async function pickFace() {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, allowsEditing: true, aspect: [1, 1] });
    if (res.canceled || !res.assets || !res.assets[0]) return;
    setBusy('face'); setPfNote({ text: 'Saving your photo…' });
    try {
      const a = res.assets[0]; let ctx = ImageManipulator.manipulate(a.uri);
      if (Math.max(a.width || 0, a.height || 0) > 800) ctx = ctx.resize((a.width || 0) >= (a.height || 0) ? { width: 800 } : { height: 800 });
      const out = await (await ctx.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.85 });
      const r = await send('/photo', {}, { field: 'photo', uri: out.uri, name: 'me.jpg', type: 'image/jpeg' }, { timeout: 60000 });
      setPfNote(r.ok ? { text: 'Photo saved.', tone: 'ok' } : { text: r.error || 'Could not save the photo.', tone: 'bad' });
      if (r.ok) setS((s) => ({ ...s, user: { ...s.user, photo: r.photo } }));
    } catch { setPfNote({ text: 'This picture could not be read. Choose another one.', tone: 'bad' }); }
    setBusy('');
  }
  async function pickLogo() {
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1 });
    if (res.canceled || !res.assets || !res.assets[0]) return;
    setBusy('logo'); setPfNote({ text: 'Saving the logo…' });
    try {
      const a = res.assets[0], big = Math.max(a.width || 0, a.height || 0) > 600;
      let ctx = ImageManipulator.manipulate(a.uri);
      if (big) ctx = ctx.resize((a.width || 0) >= (a.height || 0) ? { width: 600 } : { height: 600 });
      const img = await ctx.renderAsync();
      let out = await img.saveAsync({ format: SaveFormat.PNG }), type = 'image/png', name = 'logo.png';
      const size = (await fileBytes(out.uri)).length;
      if (size > 480 * 1024) { out = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.85 }); type = 'image/jpeg'; name = 'logo.jpg'; }
      const r = await send('/logo', {}, { field: 'logo', uri: out.uri, name, type }, { timeout: 60000 });
      setPfNote(r.ok ? { text: 'Logo saved.', tone: 'ok' } : { text: r.error || 'Could not save the logo.', tone: 'bad' });
      if (r.ok) setS((s) => ({ ...s, user: { ...s.user, logo: r.logo } }));
    } catch { setPfNote({ text: 'This picture could not be read. Choose another one.', tone: 'bad' }); }
    setBusy('');
  }
  const deleteAll = () => ask({
    title: 'Delete your account and all data?',
    text: 'All your listings, photos, requests and your details are deleted for good, and the pages you shared stop opening. This cannot be undone.',
    yes: 'Delete everything',
    fn: async () => {
      const r = await call('/account', { method: 'DELETE', json: { confirm: true } });
      if (!r.ok) return setPfNote({ text: r.error || 'Could not delete the account. Try again.', tone: 'bad' });
      await saveToken(null); const n = await start();
      if (n.ok) setS(n);
      onNotice('Your account and everything in it were deleted. This is a new, empty cabinet.'); onClose();
    },
  });

  return (
    <Sheet visible={visible} onClose={onClose} title="Account" full>
      <Text style={[F.h2, { fontSize: 17, marginBottom: 8, marginTop: 6 }]}>Your listings on any device</Text>
      <Card>
        {S.user.signIn ? <>
          <Text style={F.body}>Signed in as <Text style={{ fontWeight: '700' }}>{S.user.signIn}</Text></Text>
          <Btn title="Sign out" kind="plain" small style={{ marginTop: 12 }} busy={busy === 'out'} onPress={signOut} />
        </> : <>
          <Text style={F.dim}>Right now your listings are kept on this phone only. Add your e-mail and you can open them on any phone or computer — no password, just a code we send you.</Text>
          <Field label="E-mail" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={160} last={stage !== 'code'} editable={busy !== 'send'} />
          {stage === 'code' ? <Field label="Code from the e-mail" value={code} onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 6))} placeholder="6 digits" keyboardType="number-pad" autoComplete="one-time-code" maxLength={6} last /> : null}
          {stage === 'code'
            ? <><Btn title="Sign in" style={{ marginTop: 12 }} disabled={code.length !== 6} busy={busy === 'code'} onPress={signIn} />
                <Btn title="Send a new code" kind="ghost" small style={{ marginTop: 6 }} busy={busy === 'send'} onPress={sendCode} /></>
            : <Btn title="E-mail me a code" style={{ marginTop: 12 }} disabled={!/^\S+@\S+\.\S+$/.test(email.trim())} busy={busy === 'send'} onPress={sendCode} />}
        </>}
        <Note text={si.text} tone={si.tone} style={{ marginTop: 10 }} />
      </Card>

      <Text style={[F.h2, { fontSize: 17, marginBottom: 2, marginTop: 6 }]}>Your details on listing pages</Text>
      <Text style={[F.small, { marginBottom: 8 }]}>Optional. Leave a field empty and it simply does not appear.</Text>
      <Card>
        {PROFILE.map(([k, label, auto, caps], i) => (
          <Field key={k} label={label} value={pf[k] || ''} onChangeText={(t) => setPf((p) => ({ ...p, [k]: t }))} autoComplete={auto} autoCapitalize={caps}
            keyboardType={k === 'phone' ? 'phone-pad' : k === 'email' ? 'email-address' : 'default'} maxLength={k === 'email' ? 160 : k === 'brokerage' ? 100 : k === 'name' ? 80 : 40} />
        ))}
        <Field label="Website" value={pf.website || ''} onChangeText={(t) => setPf((x) => ({ ...x, website: t }))} placeholder="yourname.com" keyboardType="url" autoCapitalize="none" maxLength={200} last />
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
          {S.user.photo ? <Image source={{ uri: abs(S.user.photo) }} style={{ width: 56, height: 56, borderRadius: 28, backgroundColor: C.bg, marginRight: 12 }} accessibilityLabel="Your photo" /> : null}
          <Btn title={S.user.photo ? 'Change your photo' : 'Add your photo'} kind="plain" small busy={busy === 'face'} onPress={pickFace} style={{ flex: 1 }} />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
          {S.user.logo ? <Image source={{ uri: abs(S.user.logo) }} style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: C.bg, marginRight: 12 }} resizeMode="contain" accessibilityLabel="Your logo" /> : null}
          <Btn title={S.user.logo ? 'Change the logo' : 'Add a logo'} kind="plain" small busy={busy === 'logo'} onPress={pickLogo} style={{ flex: 1 }} />
        </View>
      </Card>

      <Text style={[F.h2, { fontSize: 17, marginBottom: 2, marginTop: 6 }]}>Ways to reach you</Text>
      <Text style={[F.small, { marginBottom: 8 }]}>Buyers tap a button on your page and land straight in a chat with you. Fill in only the ones you use.</Text>
      <Card>
        {REACH.map(([k, label, hint, kb], i) => (
          <Field key={k} label={label} value={(pf.socials && pf.socials[k]) || ''} onChangeText={(t) => setPf((x) => ({ ...x, socials: { ...(x.socials || {}), [k]: t } }))} placeholder={hint} keyboardType={kb} autoCapitalize="none" maxLength={120} last={i === REACH.length - 1} />
        ))}
      </Card>
      <Card style={{ paddingVertical: 6 }}>
        <SwitchRow title="Show my name on photos" sub="Your brokerage or your name appears in the corner of every photo on your pages." value={!!pf.mark} onValueChange={(v) => setPf((x) => ({ ...x, mark: v }))} last />
      </Card>
      <Btn title="Save details" busy={busy === 'pf'} onPress={saveProfile} />
      <Note text={pfNote.text} tone={pfNote.tone} center style={{ marginTop: 10 }} />

      {S.user.page ? <>
        <Text style={[F.h2, { fontSize: 17, marginBottom: 2, marginTop: 18 }]}>Your own page</Text>
        <Text style={[F.small, { marginBottom: 8 }]}>One link with you, your contacts and everything you have on the market. Put it in your profile or send it to a client.</Text>
        <Card>
          <Text style={F.body} numberOfLines={1} ellipsizeMode="middle">{abs(S.user.page).replace(/^https:\/\//, '')}</Text>
          <View style={{ flexDirection: 'row', marginTop: 12 }}>
            <Btn title="Share" kind="plain" small style={{ flex: 1, marginRight: 8 }} onPress={() => RNShare.share({ message: `${S.user.name || 'My listings'}\n${abs(S.user.page)}` }).catch(() => {})} />
            <Btn title="Open" kind="plain" small style={{ flex: 1 }} onPress={() => Linking.openURL(abs(S.user.page)).catch(() => {})} />
          </View>
        </Card>
      </> : null}
      <View style={{ height: 8 }} />

      <Text style={[F.h2, { fontSize: 17, marginBottom: 2, marginTop: 10 }]}>Something not working?</Text>
      <Text style={[F.small, { marginBottom: 8 }]}>Tell us in a few words and we will look into it.</Text>
      <Card>
        <Field label="What happened" value={fb} onChangeText={setFb} placeholder="For example: the photo did not upload" multiline minHeight={72} maxLength={1000} last={!!(S.user.signIn || S.user.email)} />
        {S.user.signIn || S.user.email ? null
          : <Field label="Your e-mail, if you want an answer" value={fbMail} onChangeText={setFbMail} placeholder="you@example.com" keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={160} last />}
        <Btn title="Send" kind="plain" small style={{ marginTop: 12 }} disabled={fb.trim().length < 5} busy={busy === 'fb'} onPress={sendFeedback} />
        <Note text={fbNote.text} tone={fbNote.tone} style={{ marginTop: 10 }} />
      </Card>
      <View style={{ height: 8 }} />

      <Btn title="Privacy policy" kind="ghost" small onPress={() => Linking.openURL(BASE + '/privacy/').catch(() => {})} />
      <Btn title="Terms of use" kind="ghost" small onPress={() => Linking.openURL(BASE + '/terms/').catch(() => {})} />
      <Btn title="Delete my account and data" kind="danger" small style={{ marginTop: 6 }} onPress={deleteAll} />
      <Text style={[F.small, { textAlign: 'center', marginTop: 10, paddingVertical: 8 }]} onPress={() => setTaps(taps + 1)} suppressHighlighting>RealtyCopilot {APP_VERSION}</Text>
      {taps >= 5 ? <Card><Text style={[F.h2, { fontSize: 15 }]}>Diagnostics</Text><Text style={[F.small, { marginTop: 6 }]} selectable>{TROUBLE.length ? TROUBLE.join('\n') : 'Nothing went wrong in this session.'}</Text></Card> : null}
      <Confirm ask={conf} onClose={() => ask(null)} />
    </Sheet>
  );
}
