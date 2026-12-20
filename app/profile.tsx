import React from 'react';
import {
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { router } from 'expo-router';

import Card from '../src/components/Card';
import { COLORS, SPACING } from '../src/constants/theme';
import { useAuth } from '../src/context/AuthContext';

export default function Profile() {
  const { employee } = useAuth();

  return (
    <View style={s.page}>
      <View style={s.header}>
        <Pressable onPress={() => router.back()}>
          <Text style={s.back}>‹ Back</Text>
        </Pressable>

        <Text style={s.title}>Profile</Text>

        <View style={{ width: 45 }} />
      </View>

      <Card>
        <Text style={s.name}>{employee?.name}</Text>

        <Text style={s.role}>{employee?.designation}</Text>

        <View style={s.line} />

        <Text style={s.item}>
          Employee Code: {employee?.employeeCode}
        </Text>

        <Text style={s.item}>
          Department: {employee?.department}
        </Text>
      </Card>
    </View>
  );
}

const s = StyleSheet.create({
  page: {
    flex: 1,
    backgroundColor: COLORS.background,
    padding: SPACING.md,
  },

  header: {
    paddingTop: 45,
    paddingBottom: 20,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },

  back: {
    color: COLORS.primary,
    fontWeight: '700',
  },

  title: {
    fontSize: 20,
    fontWeight: '800',
  },

  name: {
    fontSize: 25,
    fontWeight: '800',
    color: COLORS.text,
  },

  role: {
    color: COLORS.muted,
    marginTop: 4,
  },

  line: {
    height: 1,
    backgroundColor: COLORS.border,
    marginVertical: 20,
  },

  item: {
    fontSize: 16,
    marginBottom: 12,
    color: COLORS.text,
  },
});