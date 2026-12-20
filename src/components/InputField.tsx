import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADIUS } from '../constants/theme';

type Props = {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  /** true = this is a password field: it gets a small eye button to show / hide what is typed. */
  secureTextEntry?: boolean;
  keyboardType?: any;
  maxLength?: number;
  autoFocus?: boolean;
  editable?: boolean;
  textContentType?: any;
  autoComplete?: any;
  /** Small helper text under the field. */
  hint?: string;
};

export default function InputField({
  label,
  value,
  onChangeText,
  placeholder,
  secureTextEntry = false,
  keyboardType,
  maxLength,
  autoFocus,
  editable = true,
  textContentType,
  autoComplete,
  hint,
}: Props) {
  // Password fields start hidden (dots). Tapping the eye shows or hides what is typed.
  const [hidden, setHidden] = useState(true);

  return (
    <View style={s.wrap}>
      <Text style={s.label}>{label}</Text>

      <View style={[s.field, !editable && s.readOnly]}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          secureTextEntry={secureTextEntry && hidden}
          keyboardType={keyboardType}
          maxLength={maxLength}
          autoFocus={autoFocus}
          editable={editable}
          textContentType={textContentType}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect={false}
          style={[s.input, !editable && s.readOnlyText]}
        />

        {secureTextEntry ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            hitSlop={10}
            style={s.eye}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
          >
            <Ionicons name={hidden ? 'eye-outline' : 'eye-off-outline'} size={22} color={COLORS.muted} />
          </Pressable>
        ) : null}
      </View>

      {hint ? <Text style={s.hint}>{hint}</Text> : null}
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { marginBottom: 14 },
  label: { fontWeight: '600', color: COLORS.text, marginBottom: 7 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    backgroundColor: '#fff',
  },
  input: {
    flex: 1,
    padding: 14,
    fontSize: 16,
  },
  eye: {
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  readOnly: { backgroundColor: '#F3F4F6' },
  readOnlyText: { color: COLORS.muted },
  hint: { marginTop: 6, color: COLORS.muted, fontSize: 12 },
});
