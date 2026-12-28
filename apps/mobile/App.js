// RealtyCopilot: listings from your phone. Two screens (the list and one listing) and a few panels that slide up.
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { C, F } from './src/theme';
import { call, start } from './src/api';
import { Btn, Card, Field, Note, Sheet, Spinner } from './src/ui';
import { Mark } from './src/icons';
import ListScreen from './src/ListScreen';
import EditorScreen from './src/EditorScreen';
import AccountSheet from './src/AccountSheet';

export default function App() {
  const [S, setS] = useState(null);                 // the cabinet as the server gave it
  const [bootErr, setBootErr] = useState(''), [leads, setLeads] = useState([]);
  const [edit, setEdit] = useState(null);           // null: the list; { id, startWith }: one listing
  const [msg, setMsg] = useState(''), [acct, setAcct] = useState(false);
  const [pay, setPay] = useState(null), [payEmail, setPayEmail] = useState(''), [payNote, setPayNote] = useState({ text: '' }), [payBusy, setPayBusy] = useState(false);

  const loadLeads = useCallback(async () => { const r = await call('/leads'); if (r.ok) setLeads(r.leads || []); }, []);
  const boot = useCallback(async () => {
    setBootErr('');
    const r = await start();
    if (!r.ok) return setBootErr(r.error || 'RealtyCopilot is not reachable right now. Try again in a minute.');
    setS(r); loadLeads();
  }, []);
  useEffect(() => { boot(); }, []);
  const refresh = useCallback(async () => { const r = await call('/me'); if (r.ok) { setS(r); loadLeads(); } else if (r.status === 401) boot(); return r.ok; }, []);

  const paywall = (price) => { setPayEmail(S.user.email || S.user.signIn || ''); setPayNote({ text: '' }); setPay({ price: price || S.limits.price || 50 }); };
  const newListing = () => { if (S.user.plan === 'free' && S.usage.listings >= S.limits.listings) return paywall(); setMsg(''); setEdit({ id: null, startWith: true }); };
  async function notify() {
    setPayBusy(true);
    const r = await call('/waitlist', { method: 'POST', json: { email: payEmail.trim(), note: 'paid plan (app)' } }); setPayBusy(false);
    setPayNote(r.ok ? { text: 'Thank you. We will write to you when the paid plan opens.', tone: 'ok' } : { text: r.error || 'Could not save. Try again.', tone: 'bad' });
  }

  return (
    <SafeAreaProvider>
      <StatusBar style="dark" />
      {!S ? (
        <View style={{ flex: 1, backgroundColor: C.bg, alignItems: 'center', justifyContent: 'center', padding: 28 }}>
          <Mark size={64} bg={C.green} color={C.white} />
          <Text style={[F.h2, { marginTop: 14 }]}>RealtyCopilot</Text>
          {bootErr ? <><Note text={bootErr} tone="bad" center style={{ marginTop: 14 }} /><Btn title="Try again" style={{ marginTop: 16, alignSelf: 'stretch' }} onPress={boot} /></> : <Spinner />}
        </View>
      ) : edit ? (
        <EditorScreen key={edit.id || 'new'} S={S} setS={setS} listingId={edit.id} startWith={edit.startWith} onPaywall={paywall}
          onLeave={(note) => { setEdit(null); setMsg(note || ''); refresh(); }} />
      ) : (
        <ListScreen S={S} setS={setS} leads={leads} msg={msg} onRefresh={refresh} onNew={newListing} onEdit={(id) => { setMsg(''); setEdit({ id }); }} onAccount={() => setAcct(true)} />
      )}

      {S ? <AccountSheet visible={acct} onClose={() => setAcct(false)} S={S} setS={(v) => { setS(v); loadLeads(); }} onNotice={setMsg} /> : null}

      <Sheet visible={!!pay} onClose={() => setPay(null)}>
        <Text style={[F.h2, { textAlign: 'center' }]} accessibilityRole="header">You have used your {S ? S.limits.listings : 3} free listings</Text>
        <Text style={[F.dim, { textAlign: 'center', marginTop: 8, marginBottom: 14 }]}>The paid plan — <Text style={{ fontWeight: '700', color: C.text }}>${pay ? pay.price : 50} a month</Text>, unlimited listings — opens soon. Leave your e-mail and we will tell you the day it does.</Text>
        <Card><Field label="E-mail" value={payEmail} onChangeText={setPayEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" maxLength={160} last /></Card>
        <Btn title="Notify me" busy={payBusy} disabled={!/^\S+@\S+\.\S+$/.test(payEmail.trim())} onPress={notify} />
        <Btn title="Close" kind="plain" style={{ marginTop: 10 }} onPress={() => setPay(null)} />
        <Note text={payNote.text} tone={payNote.tone} center style={{ marginTop: 10 }} />
      </Sheet>
    </SafeAreaProvider>
  );
}
