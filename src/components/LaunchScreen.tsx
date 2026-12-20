import React, { useEffect, useRef, useState } from 'react';
import { Animated, Image, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';

/* ------------------------------------------------------------------
   Launch photo: shown once each time the app is opened (not when you come back from another app).
   Change the numbers here to adjust it.
   ------------------------------------------------------------------ */
const HOLD_MS = 2200;        // how long the photo stays fully visible
const FADE_MS = 400;         // fade-out time. Total on screen = about 2.6 seconds
const MAX_WAIT_MS = 6000;    // safety: never keep the person waiting longer than this
const SHOW_BRAND = true;     // the small logo and name on the sky; set to false for the photo alone

// Which part of the photo stays visible on tall, narrow phones (0 = left/top, 1 = right/bottom).
// The worker is on the right and low in the picture.
const FOCUS_X = 0.78;
const FOCUS_Y = 0.85;

const PHOTO = require('../../assets/launch-photo.jpg'); // 1080 x 1920
const PHOTO_W = 1080;
const PHOTO_H = 1920;
const LOGO = require('../../assets/icon.png');

type Props = {
  /** true when the app is ready to show the login screen (the photo never closes before this). */
  ready: boolean;
};

export default function LaunchScreen({ ready }: Props) {
  const { width: W, height: H } = useWindowDimensions();
  const opacity = useRef(new Animated.Value(1)).current;
  const [visible, setVisible] = useState(true);
  const [heldLongEnough, setHeldLongEnough] = useState(false);
  const closing = useRef(false);

  const close = () => {
    if (closing.current) return;
    closing.current = true;
    Animated.timing(opacity, { toValue: 0, duration: FADE_MS, useNativeDriver: true }).start(() => setVisible(false));
  };

  // 1) the minimum time the photo is shown
  useEffect(() => {
    const t = setTimeout(() => setHeldLongEnough(true), HOLD_MS);
    return () => clearTimeout(t);
  }, []);

  // 2) close when the minimum time has passed AND the app is ready
  useEffect(() => {
    if (heldLongEnough && ready) close();
  }, [heldLongEnough, ready]);

  // 3) safety net
  useEffect(() => {
    const t = setTimeout(close, MAX_WAIT_MS);
    return () => clearTimeout(t);
  }, []);

  // The system splash screen (logo on black) stays until the photo is drawn, so there is no white flash in between.
  const hideSystemSplash = () => { SplashScreen.hideAsync().catch(() => {}); };
  useEffect(() => {
    const t = setTimeout(hideSystemSplash, 1500);
    return () => clearTimeout(t);
  }, []);

  if (!visible) return null;

  // "cover" the whole screen, but keep the part of the photo that matters in view
  const scale = Math.max(W / PHOTO_W, H / PHOTO_H);
  const dw = PHOTO_W * scale;
  const dh = PHOTO_H * scale;
  const badge = Math.round(W * 0.2);

  return (
    <Animated.View style={[s.root, { opacity }]}>
      <Pressable
        style={{ flex: 1 }}
        onPress={close}
        accessibilityRole="button"
        accessibilityLabel="Mahatta Attendance. Tap to continue."
      >
        <Image
          source={PHOTO}
          onLoad={hideSystemSplash}
          fadeDuration={0}
          style={{ position: 'absolute', width: dw, height: dh, left: -(dw - W) * FOCUS_X, top: -(dh - H) * FOCUS_Y }}
        />

        {SHOW_BRAND ? (
          <View style={[s.brand, { top: H * 0.075 }]}>
            <Image source={LOGO} style={{ width: badge, height: badge, borderRadius: badge * 0.2237 }} />
            <Text style={[s.name, { fontSize: Math.min(26, W * 0.058), marginTop: W * 0.035 }]}>Mahatta Attendance</Text>
          </View>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  root: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#000',
    zIndex: 1000,
    elevation: 1000,
  },
  brand: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  name: {
    color: '#17212B',
    fontWeight: '800',
  },
});
