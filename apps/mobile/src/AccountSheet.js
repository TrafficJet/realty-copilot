// Account: sign-in by a code from e-mail, the agent's details shown on listing pages, and deleting everything.
import React, { useEffect, useState } from 'react';
import { Image, Linking, Text, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { C, F } from './theme';
import { BASE, APP_VERSION } from './config';
import { abs, call, fileBytes, send, saveToken, start, TROUBLE } from './api';
import { Btn, Card, Confirm, Field, Note, Sheet } from './ui';

const PROFILE = [['name', 'Your name', 'name', 'words'], ['brokerage', 'Brokerage', undefined, 'words'], ['phone', 'Phone', 'tel', 'none'], ['email', 'E-mail', 'email', 'none'], ['license', 'License number', undefined, 'characters']];

export default function AccountSheet({ visible, onClose, S, setS, onNotice }) {
  const [conf, ask] = useState(null), [taps, setTaps] = useState(0);
  const [email, setEmail] = useState(''), [code, setCode] = useState(''), [stage, setStage] = useState('email');
  const [si, setSi] = useState({ text: '', tone: undefined }), [busy, setBusy] = useState('');
  const [pf, setPf] = useState({}), [pfNote, setPfNote] = useState({ text: '', tone: undefined });

  useEffect(() => {
    if (!visible) return;
    setPf({ name: S.user.name, brokerage: S.user.brokerage, phone: S.user.phone, email: S.user.email, license: S.user.license });
    setPfNote({ text: '' }); setSi({ text: '' }); setStage('email'); setCode('');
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
    if (r.ok) setS((s) => ({ ...s, user: { ...s.user, ...pf } }));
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
            keyboardType={k === 'phone' ? 'phone-pad' : k === 'email' ? 'email-address' : 'default'} maxLength={k === 'email' ? 160 : k === 'brokerage' ? 100 : k === 'name' ? 80 : 40} last={i === PROFILE.length - 1} />
        ))}
        <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
          {S.user.logo ? <Image source={{ uri: abs(S.user.logo) }} style={{ width: 56, height: 56, borderRadius: 12, backgroundColor: C.bg, marginRight: 12 }} resizeMode="contain" accessibilityLabel="Your logo" /> : null}
          <Btn title={S.user.logo ? 'Change the logo' : 'Add a logo'} kind="plain" small busy={busy === 'logo'} onPress={pickLogo} style={{ flex: 1 }} />
        </View>
        <Btn title="Save details" style={{ marginTop: 12 }} busy={busy === 'pf'} onPress={saveProfile} />
        <Note text={pfNote.text} tone={pfNote.tone} style={{ marginTop: 10 }} />
      </Card>

      <Btn title="Privacy policy" kind="ghost" small onPress={() => Linking.openURL(BASE + '/privacy/').catch(() => {})} />
      <Btn title="Terms of use" kind="ghost" small onPress={() => Linking.openURL(BASE + '/terms/').catch(() => {})} />
      <Btn title="Delete my account and data" kind="danger" small style={{ marginTop: 6 }} onPress={deleteAll} />
      <Text style={[F.small, { textAlign: 'center', marginTop: 10, paddingVertical: 8 }]} onPress={() => setTaps(taps + 1)} suppressHighlighting>RealtyCopilot {APP_VERSION}</Text>
      {taps >= 5 ? <Card><Text style={[F.h2, { fontSize: 15 }]}>Diagnostics</Text><Text style={[F.small, { marginTop: 6 }]} selectable>{TROUBLE.length ? TROUBLE.join('\n') : 'Nothing went wrong in this session.'}</Text></Card> : null}
      <Confirm ask={conf} onClose={() => ask(null)} />
    </Sheet>
  );
}
