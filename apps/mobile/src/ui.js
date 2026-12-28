// Small building blocks shared by every screen.
import React from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { C, F, R, shadow } from './theme';

// The main button is black; "plain" is grey; "danger" is red text. All are at least 52 pt tall (48 for small).
export function Btn({ title, onPress, kind = 'main', icon, busy, disabled, small, style, label }) {
  const off = disabled || busy;
  const bg = kind === 'main' ? C.black : kind === 'green' ? C.green : kind === 'red' ? C.red : kind === 'plain' ? '#e9e9ee' : 'transparent';
  const fg = kind === 'main' || kind === 'green' || kind === 'red' ? C.white : kind === 'danger' ? C.red : C.text;
  return (
    <Pressable onPress={onPress} disabled={off} accessibilityRole="button" accessibilityLabel={label || title} accessibilityState={{ disabled: !!off, busy: !!busy }}
      style={({ pressed }) => [st.btn, small && st.btnSmall, { backgroundColor: bg, opacity: busy ? 0.7 : off ? 0.45 : pressed ? 0.75 : 1 }, style]}>
      {busy ? <ActivityIndicator color={fg} style={{ marginRight: title ? 8 : 0 }} /> : icon ? <View style={{ marginRight: title ? 8 : 0 }}>{icon(fg)}</View> : null}
      {title ? <Text style={[F.btn, small && { fontSize: 15 }, { color: fg }]} numberOfLines={1}>{title}</Text> : null}
    </Pressable>
  );
}

export const Card = ({ children, style }) => <View style={[st.card, style]}>{children}</View>;

// "1  Photos" style heading of a step.
export const Step = ({ n, title, right }) => (
  <View style={st.step}>
    <View style={st.stepN}><Text style={st.stepNT}>{n}</Text></View>
    <Text style={[F.h2, { flex: 1 }]}>{title}</Text>
    {right}
  </View>
);

// A labelled text field with a thin line under it.
export function Field({ label, value, onChangeText, placeholder, multiline, keyboardType, autoCapitalize, autoComplete, maxLength, last, inputRef, minHeight, onBlur, returnKeyType, onSubmitEditing, editable = true }) {
  return (
    <View style={[st.field, last && { borderBottomWidth: 0 }]}>
      <Text style={F.label}>{label}</Text>
      <TextInput ref={inputRef} value={value} onChangeText={onChangeText} placeholder={placeholder} placeholderTextColor={C.faint} multiline={multiline} editable={editable}
        keyboardType={keyboardType} autoCapitalize={autoCapitalize} autoComplete={autoComplete} maxLength={maxLength} onBlur={onBlur} returnKeyType={returnKeyType} onSubmitEditing={onSubmitEditing}
        accessibilityLabel={label} textAlignVertical={multiline ? 'top' : 'center'}
        style={[F.body, st.input, multiline && { minHeight: minHeight || 96, paddingTop: 6 }]} />
    </View>
  );
}

export const SwitchRow = ({ title, sub, value, onValueChange, disabled, last }) => (
  <View style={[st.row, last && { borderBottomWidth: 0 }]}>
    <View style={{ flex: 1, paddingRight: 12 }}>
      <Text style={F.body}>{title}</Text>
      {sub ? <Text style={[F.small, { marginTop: 2 }]}>{sub}</Text> : null}
    </View>
    <Switch value={value} onValueChange={onValueChange} disabled={disabled} trackColor={{ true: C.green, false: '#d1d1d6' }} thumbColor={C.white} accessibilityLabel={title} />
  </View>
);

export const Chip = ({ text, tone = 'plain', style }) => {
  const bg = tone === 'live' ? C.greenSoft : tone === 'warn' ? C.amberSoft : tone === 'dark' ? 'rgba(17,17,20,0.78)' : '#ececf1';
  const fg = tone === 'live' ? C.greenDark : tone === 'warn' ? C.amber : tone === 'dark' ? C.white : C.dim;
  return <View style={[st.chip, { backgroundColor: bg }, style]}>{tone === 'live' ? <View style={st.dot} /> : null}<Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '700', color: fg }}>{text}</Text></View>;
};

export const Segmented = ({ options, value, onChange }) => (
  <View style={st.seg} accessibilityRole="tablist">
    {options.map((o) => {
      const on = o.value === value;
      return (
        <Pressable key={o.value} onPress={() => onChange(o.value)} accessibilityRole="tab" accessibilityState={{ selected: on }} style={[st.segItem, on && st.segOn]}>
          <Text style={[F.btn, { fontSize: 15, color: on ? C.text : C.dim }]}>{o.label}</Text>
        </Pressable>
      );
    })}
  </View>
);

// A message line: grey for news, red for trouble, green for done.
export const Note = ({ text, tone, center, style }) => text
  ? <Text accessibilityLiveRegion="polite" style={[F.dim, { color: tone === 'bad' ? C.red : tone === 'ok' ? C.greenDark : C.dim, textAlign: center ? 'center' : 'left' }, style]}>{text}</Text> : null;

export const Banner = ({ text, onPress, action }) => (
  <Pressable onPress={onPress} disabled={!onPress} style={st.banner} accessibilityRole={onPress ? 'button' : 'text'}>
    <Text style={[F.dim, { color: C.text, flex: 1 }]}>{text}</Text>
    {action ? <Text style={[F.btn, { fontSize: 15, color: C.greenDark, marginLeft: 10 }]}>{action}</Text> : null}
  </Pressable>
);

// A panel that slides up from the bottom. The phone's Back button and a tap outside both close it.
export function Sheet({ visible, onClose, title, children, full, scroll = true }) {
  const ins = useSafeAreaInsets();
  const body = <View style={{ paddingHorizontal: 20, paddingBottom: Math.max(ins.bottom, 16) + 8 }}>{children}</View>;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView style={{ flex: 1, justifyContent: 'flex-end' }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <Pressable style={st.shade} onPress={onClose} accessibilityLabel="Close" />
        <View style={[st.sheet, full && { flex: 1, marginTop: ins.top + 12 }, !full && { maxHeight: '88%' }]}>
          <View style={st.grab} />
          {title ? <View style={st.sheetHead}>
            <Text style={[F.h2, { flex: 1, textAlign: 'center', paddingHorizontal: 56 }]} accessibilityRole="header">{title}</Text>
            <Pressable onPress={onClose} hitSlop={12} style={st.sheetDone} accessibilityRole="button"><Text style={[F.btn, { color: C.greenDark }]}>Done</Text></Pressable>
          </View> : null}
          {scroll ? <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>{body}</ScrollView> : body}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// "Are you sure?" for things that cannot be undone.
export const Confirm = ({ ask, onClose }) => (
  <Sheet visible={!!ask} onClose={onClose}>
    {ask ? <>
      <Text style={[F.h2, { textAlign: 'center', marginTop: 4 }]} accessibilityRole="header">{ask.title}</Text>
      <Text style={[F.dim, { textAlign: 'center', marginTop: 8 }]}>{ask.text}</Text>
      <Btn title={ask.yes} kind="red" style={{ marginTop: 18 }} onPress={() => { const fn = ask.fn; onClose(); fn && fn(); }} />
      <Btn title="Cancel" kind="plain" style={{ marginTop: 10 }} onPress={onClose} />
    </> : null}
  </Sheet>
);

export const Spinner = ({ text }) => (
  <View style={{ alignItems: 'center', padding: 24 }}><ActivityIndicator color={C.dim} />{text ? <Text style={[F.dim, { marginTop: 10 }]}>{text}</Text> : null}</View>
);

const st = StyleSheet.create({
  btn: { minHeight: 52, borderRadius: R.btn, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  btnSmall: { minHeight: 44, paddingHorizontal: 14, borderRadius: 12 },
  card: { backgroundColor: C.card, borderRadius: R.card, padding: 16, marginBottom: 14, ...shadow },
  step: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  stepN: { width: 28, height: 28, borderRadius: 14, backgroundColor: C.black, alignItems: 'center', justifyContent: 'center', marginRight: 10 },
  stepNT: { color: C.white, fontWeight: '700', fontSize: 15 },
  field: { borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: C.line, paddingTop: 10, paddingBottom: 4 },
  input: { paddingVertical: 6, paddingHorizontal: 0, minHeight: 40 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth * 2, borderBottomColor: C.line },
  chip: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', borderRadius: R.chip, paddingHorizontal: 9, paddingVertical: 4 },
  dot: { width: 7, height: 7, borderRadius: 4, backgroundColor: C.green, marginRight: 5 },
  seg: { flexDirection: 'row', backgroundColor: '#e9e9ee', borderRadius: 12, padding: 3, marginBottom: 6 },
  segItem: { flex: 1, minHeight: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  segOn: { backgroundColor: C.white, ...shadow },
  banner: { flexDirection: 'row', alignItems: 'center', backgroundColor: C.card, borderRadius: 14, padding: 14, marginBottom: 14 },
  shade: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: C.overlay },
  sheet: { backgroundColor: C.bg, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingTop: 8 },
  grab: { alignSelf: 'center', width: 38, height: 5, borderRadius: 3, backgroundColor: '#c7c7cc', marginBottom: 10 },
  sheetHead: { minHeight: 40, justifyContent: 'center', marginBottom: 10 },
  sheetDone: { position: 'absolute', right: 20, top: 0, bottom: 0, justifyContent: 'center' },
});
