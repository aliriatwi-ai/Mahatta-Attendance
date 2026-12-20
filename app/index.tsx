import React from 'react';
import { Redirect } from 'expo-router';

import { useAuth } from '../src/context/AuthContext';

export default function Index() {
  const { employee, loading } = useAuth();

  if (loading) {
    return null;
  }

  return (
    <Redirect
      href={employee ? '/dashboard' : '/login'}
    />
  );
}